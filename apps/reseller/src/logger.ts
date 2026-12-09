export type LogLevel = "info" | "warn" | "error";
export type LogFields = Readonly<Record<string, unknown>>;

export type Logger = {
  readonly info: (msg: string, fields?: LogFields) => void;
  readonly warn: (msg: string, fields?: LogFields) => void;
  readonly error: (msg: string, fields?: LogFields) => void;
  readonly child: (fields: LogFields) => Logger;
};

export type LoggerOptions = {
  readonly secrets: readonly string[];
  readonly write: (line: string) => void;
  readonly now?: () => Date;
};

const REDACTED = "[redacted]";
// Anything shaped like a voucher code, in any case, with or without dashes or spaces: a backstop,
// since callers log the voucher id and never the code.
const VOUCHER_CODE_PATTERNS = [
  /P[\s-]*A[\s-]*Y[\s-]*A(?:[\s-]*[0-9A-Z]){28}/gi,
  /(?:[0-9A-Z]{4}-){6}[0-9A-Z]{4}/gi,
];

function toLoggable(_key: string, value: unknown): unknown {
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Error) {
    // The cause and stack may carry request data or secrets from deeper layers.
    const code: unknown = (value as { readonly code?: unknown }).code;
    return { name: value.name, ...(code === undefined ? {} : { code }), message: value.message };
  }
  return value;
}

export function createLogger(options: LoggerOptions): Logger {
  const now = options.now ?? ((): Date => new Date());
  // Matched as they appear inside a JSON string, longest first so a secret containing another
  // is redacted whole.
  const escapedSecrets = options.secrets
    .filter((secret) => secret !== "")
    .map((secret) => JSON.stringify(secret).slice(1, -1))
    .sort((a, b) => b.length - a.length);

  const redact = (line: string): string => {
    const withoutSecrets = escapedSecrets.reduce(
      (redacted, secret) => redacted.replaceAll(secret, REDACTED),
      line,
    );
    return VOUCHER_CODE_PATTERNS.reduce(
      (redacted, pattern) => redacted.replace(pattern, REDACTED),
      withoutSecrets,
    );
  };

  const build = (baseFields: LogFields): Logger => {
    const log = (level: LogLevel, msg: string, fields: LogFields = {}): void => {
      const time = now().toISOString();
      // Assigned last as well, so a field can never overwrite them; assigned first for their order.
      const entry = Object.assign({ time, level, msg }, baseFields, fields, { time, level, msg });
      options.write(redact(JSON.stringify(entry, toLoggable)));
    };
    return {
      info: (msg, fields) => {
        log("info", msg, fields);
      },
      warn: (msg, fields) => {
        log("warn", msg, fields);
      },
      error: (msg, fields) => {
        log("error", msg, fields);
      },
      child: (fields) => build({ ...baseFields, ...fields }),
    };
  };

  return build({});
}
