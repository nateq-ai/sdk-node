import { NateqValidationError } from "./errors.js";
import type { CursorPage, CursorParams, Page } from "./types.js";

/** The `{success, data, meta}` envelope used by every resource except email. */
export interface Envelope<T> {
  data: T;
  meta?: {
    total?: number;
    page?: number;
    totalPages?: number;
    hasNext?: boolean;
    hasPrevious?: boolean;
    startCursor?: string;
    endCursor?: string;
  };
}

/** Validates an id and encodes it for use in a path. */
export function pathId(id: string): string {
  return encodeURIComponent(required("id", id));
}

export function required(name: string, value: string | undefined): string {
  if (!value?.trim()) throw new NateqValidationError(`\`${name}\` is required.`);
  return value;
}

export function requireChange(params: object): void {
  if (!Object.values(params).some((value) => value !== undefined)) {
    throw new NateqValidationError("Provide at least one field to update.");
  }
}

export function idempotency(key: string | undefined): Record<string, string> | undefined {
  return key === undefined ? undefined : { "Idempotency-Key": key };
}

export function toPage<T>({ data, meta }: Envelope<T[] | null>): Page<T> {
  const page = meta?.page ?? 1;
  const hasMore = page < (meta?.totalPages ?? 0);
  return {
    items: data ?? [],
    total: meta?.total ?? 0,
    page,
    hasMore,
    ...(hasMore ? { nextPage: page + 1 } : {}),
  };
}

export function checkCursors({ before, after }: CursorParams): void {
  if (before !== undefined && after !== undefined) {
    throw new NateqValidationError("Provide `before` or `after`, not both.");
  }
}

export function toCursorPage<T>(
  { data, meta }: Envelope<T[] | null>,
  { after }: CursorParams,
): CursorPage<T> {
  const towardsNewer = after !== undefined;
  // The API sets endCursor at the far end of the direction it was reading in.
  const end = meta?.endCursor;
  const newest = towardsNewer ? end : meta?.startCursor;
  const hasMore = Boolean(towardsNewer ? meta?.hasNext : meta?.hasPrevious) && end !== undefined;
  return {
    items: data ?? [],
    hasMore,
    ...(hasMore ? { nextCursor: end } : {}),
    ...(newest !== undefined ? { newestCursor: newest } : {}),
  };
}
