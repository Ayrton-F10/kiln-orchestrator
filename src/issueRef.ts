/**
 * The canonical form the dashboard joins issues on: `owner/repo#123`.
 *
 * A GitHub issue URL and a hand-typed canonical ref must compare equal, so both
 * go through this parser before they reach a plan's `issueRef`.
 */
export interface ParsedIssueRef {
  readonly owner: string;
  readonly repo: string;
  readonly number: number;
}

const HASH_REF = /^(?<owner>[^/]+)\/(?<repo>[^#]+)#(?<number>\d+)$/u;
const URL_REF =
  /github\.com\/(?<owner>[^/]+)\/(?<repo>[^/]+)\/issues\/(?<number>\d+)/u;

/** Parse "owner/repo#123" or a GitHub issue URL into its parts. */
export const parseIssueRef = (ref: string): ParsedIssueRef | null => {
  const trimmed = ref.trim();
  const hashMatch = HASH_REF.exec(trimmed);
  if (hashMatch?.groups !== undefined) {
    return {
      owner: hashMatch.groups.owner ?? "",
      repo: hashMatch.groups.repo ?? "",
      number: Number(hashMatch.groups.number ?? 0),
    };
  }
  const urlMatch = URL_REF.exec(trimmed);
  if (urlMatch?.groups !== undefined) {
    return {
      owner: urlMatch.groups.owner ?? "",
      repo: urlMatch.groups.repo ?? "",
      number: Number(urlMatch.groups.number ?? 0),
    };
  }
  return null;
};

/**
 * Normalize a GitHub issue reference to `owner/repo#123`. Anything that is not
 * a GitHub issue ref (a Linear identifier, for example) is returned unchanged.
 */
export const canonicalIssueRef = (ref: string): string => {
  const parsed = parseIssueRef(ref);
  if (parsed === null) {
    return ref.trim();
  }
  return `${parsed.owner}/${parsed.repo}#${String(parsed.number)}`;
};
