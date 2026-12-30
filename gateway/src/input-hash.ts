import { createHash } from "node:crypto";

const sorted = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(sorted)
    : value && typeof value === "object"
      ? Object.fromEntries(
          Object.entries(value)
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([k, v]) => [k, sorted(v)]),
        )
      : value;

/** Equal for equal inputs, in whatever order their names come. */
export const hashOf = (input: unknown) =>
  createHash("sha256")
    .update(JSON.stringify(sorted(input ?? {})))
    .digest("hex");
