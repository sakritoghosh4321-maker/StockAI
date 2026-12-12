const TRUSTED_SOURCE_HOSTS = ["hdfc.bank.in", "nseindia.com"];

export function getSafeCorporateActionSourceLinks(sourceUrl) {
  return String(sourceUrl || "")
    .split(/\s+/)
    .filter(Boolean)
    .filter((value) => {
      try {
        const url = new URL(value);

        return (
          url.protocol === "https:" &&
          !url.username &&
          !url.password &&
          TRUSTED_SOURCE_HOSTS.some(
            (host) => url.hostname === host || url.hostname.endsWith(`.${host}`)
          )
        );
      } catch {
        return false;
      }
    });
}
