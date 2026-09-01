const DEFAULT_MAX_EVENT_BYTES = 8 * 1024 * 1024;

export class TraceParseError extends Error {
  constructor(message, offset) {
    super(`${message} at character ${offset}`);
    this.name = 'TraceParseError';
    this.offset = offset;
  }
}

/**
 * Yield one event at a time from a Chrome trace object or a raw event array.
 * The parser only retains the current event, so input size does not dictate
 * peak memory use.
 */
export async function* parseTraceEvents(
  readable,
  { maxEventBytes = DEFAULT_MAX_EVENT_BYTES } = {},
) {
  if (!readable || typeof readable[Symbol.asyncIterator] !== 'function') {
    throw new TypeError('readable must be an async iterable');
  }

  const decoder = new TextDecoder();
  let mode = 'root';
  let offset = 0;
  let rootBraceDepth = 0;
  let rootBracketDepth = 0;
  let rootInString = false;
  let rootEscaped = false;
  let rootString = '';
  let rootStringIsTopLevel = false;
  let candidateKey = null;
  let currentKey = null;
  let sawRoot = false;

  let eventBuffer = '';
  let eventBytes = 0;
  let eventDepth = 0;
  let eventInString = false;
  let eventEscaped = false;
  let eventCount = 0;
  let eventsWrapped = false;

  const startEvent = (character) => {
    if (character !== '{') {
      throw new TraceParseError('Expected an event object', offset);
    }
    eventBuffer = character;
    eventBytes = 1;
    eventDepth = 1;
    eventInString = false;
    eventEscaped = false;
    mode = 'event';
  };

  const appendEvent = (character) => {
    eventBuffer += character;
    eventBytes += Buffer.byteLength(character);
    if (eventBytes > maxEventBytes) {
      throw new TraceParseError(
        `Event exceeds the ${maxEventBytes}-byte safety limit`,
        offset,
      );
    }
  };

  const chunks = readable[Symbol.asyncIterator]();
  while (true) {
    const { value, done } = await chunks.next();
    const text =
      typeof value === 'string'
        ? value
        : decoder.decode(done ? undefined : value, { stream: !done });

    for (const character of text) {
      offset += 1;

      if (mode === 'done') {
        if (!/\s/.test(character)) {
          throw new TraceParseError('Unexpected content after trace', offset);
        }
        continue;
      }

      if (mode === 'ignore') continue;

      if (mode === 'events') {
        if (/\s|,/.test(character)) continue;
        if (character === ']') {
          mode = eventsWrapped ? 'ignore' : 'done';
          continue;
        }
        startEvent(character);
        continue;
      }

      if (mode === 'event') {
        appendEvent(character);

        if (eventInString) {
          if (eventEscaped) {
            eventEscaped = false;
          } else if (character === '\\') {
            eventEscaped = true;
          } else if (character === '"') {
            eventInString = false;
          }
          continue;
        }

        if (character === '"') {
          eventInString = true;
        } else if (character === '{' || character === '[') {
          eventDepth += 1;
        } else if (character === '}' || character === ']') {
          eventDepth -= 1;
          if (eventDepth < 0) {
            throw new TraceParseError('Unbalanced event object', offset);
          }
          if (eventDepth === 0) {
            let event;
            try {
              event = JSON.parse(eventBuffer);
            } catch (error) {
              throw new TraceParseError(`Invalid event JSON: ${error.message}`, offset);
            }
            eventCount += 1;
            yield event;
            eventBuffer = '';
            eventBytes = 0;
            mode = 'events';
          }
        }
        continue;
      }

      // Root discovery deliberately understands only enough JSON structure to
      // locate a top-level traceEvents array. Event objects use JSON.parse.
      if (!sawRoot) {
        if (/\s/.test(character)) continue;
        sawRoot = true;
        if (character === '[') {
          mode = 'events';
          continue;
        }
        if (character !== '{') {
          throw new TraceParseError('Expected a trace object or event array', offset);
        }
        rootBraceDepth = 1;
        continue;
      }

      if (rootInString) {
        if (rootEscaped) {
          rootEscaped = false;
          if (rootStringIsTopLevel) rootString += character;
        } else if (character === '\\') {
          rootEscaped = true;
          if (rootStringIsTopLevel) rootString += character;
        } else if (character === '"') {
          rootInString = false;
          if (rootStringIsTopLevel) {
            try {
              candidateKey = JSON.parse(`"${rootString}"`);
            } catch {
              throw new TraceParseError('Invalid JSON string', offset);
            }
          }
        } else if (rootStringIsTopLevel) {
          rootString += character;
        }
        continue;
      }

      if (character === '"') {
        rootInString = true;
        rootEscaped = false;
        rootStringIsTopLevel = rootBraceDepth === 1 && rootBracketDepth === 0;
        rootString = '';
        continue;
      }

      if (!/\s/.test(character) && candidateKey !== null) {
        if (character === ':') {
          currentKey = candidateKey;
        }
        candidateKey = null;
      }

      if (
        character === '[' &&
        rootBraceDepth === 1 &&
        rootBracketDepth === 0 &&
        currentKey === 'traceEvents'
      ) {
        currentKey = null;
        eventsWrapped = true;
        mode = 'events';
        continue;
      }

      if (character === '{') rootBraceDepth += 1;
      if (character === '}') rootBraceDepth -= 1;
      if (character === '[') rootBracketDepth += 1;
      if (character === ']') rootBracketDepth -= 1;

      if (!/\s|:/.test(character)) currentKey = null;
      if (rootBraceDepth < 0 || rootBracketDepth < 0) {
        throw new TraceParseError('Unbalanced trace object', offset);
      }
    }

    if (done) break;
  }

  if (mode === 'event') {
    throw new TraceParseError('Trace ended inside an event', offset);
  }
  if (rootInString) {
    throw new TraceParseError('Trace ended inside a string', offset);
  }
  if (!sawRoot) {
    throw new TraceParseError('Trace is empty', offset);
  }
  if (mode === 'root') {
    throw new TraceParseError('No top-level traceEvents array found', offset);
  }
  if (mode !== 'done' && mode !== 'ignore') {
    throw new TraceParseError('Trace event array is not closed', offset);
  }

  return eventCount;
}
