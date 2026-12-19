export type CodingReference = {
  title: string;
  url: string;
  snippet: string;
};

const TRUSTED_HOSTS = ["cms.gov", "aapc.com"];

export function filterCodingReferences(references: readonly CodingReference[]): CodingReference[] {
  const trusted: CodingReference[] = [];

  for (const reference of references) {
    let url: URL;
    try {
      url = new URL(reference.url);
    } catch {
      continue;
    }

    const host = url.hostname.toLowerCase();
    const isTrustedHost = TRUSTED_HOSTS.some(
      (trustedHost) => host === trustedHost || host.endsWith(`.${trustedHost}`),
    );
    if (url.protocol !== "https:" || !isTrustedHost) continue;

    trusted.push({
      title: reference.title.trim().slice(0, 160) || host,
      url: url.toString(),
      snippet: reference.snippet.replace(/\s+/g, " ").trim().slice(0, 280),
    });
    if (trusted.length === 3) break;
  }

  return trusted;
}

export function formatCodingReferences(references: readonly CodingReference[]): string {
  return references
    .map((reference) => `- [${reference.title}](${reference.url}): ${reference.snippet}`)
    .join("\n");
}
