const escapeHtml = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");

const bannerParts = (error: string | null, successBanner: string): string[] => {
  const parts: string[] = [];
  if (error !== null) {
    parts.push(
      `<div class="banner error">Failed to load runs. ${escapeHtml(error)} <button type="button" data-retry>Retry</button></div>`,
    );
  }
  if (successBanner !== "") {
    parts.push(
      `<div class="banner success">${escapeHtml(successBanner)}</div>`,
    );
  }
  return parts;
};

export const renderShellBanners = (
  root: ShadowRoot,
  error: string | null,
  successBanner: string,
): void => {
  const banners = root.querySelector<HTMLElement>(".banners");
  if (banners === null) {
    return;
  }
  banners.innerHTML = bannerParts(error, successBanner).join("");
};
