const escapeHtml = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");

export interface ShellBannerInput {
  readonly error: string | null;
  readonly actionError: string | null;
  readonly success: string;
  readonly stateError: string | null;
}

const bannerParts = (input: ShellBannerInput): string[] => {
  const parts: string[] = [];
  if (input.error !== null) {
    parts.push(
      `<div class="banner error">Failed to load runs. ${escapeHtml(input.error)} <button type="button" data-retry>Retry</button></div>`,
    );
  }
  if (input.actionError !== null && input.actionError !== "") {
    parts.push(
      `<div class="banner error" role="alert">${escapeHtml(input.actionError)}</div>`,
    );
  }
  if (input.stateError !== null && input.stateError !== "") {
    parts.push(
      `<div class="banner warning" role="status">Dashboard state: ${escapeHtml(input.stateError)}</div>`,
    );
  }
  if (input.success !== "") {
    parts.push(
      `<div class="banner success">${escapeHtml(input.success)}</div>`,
    );
  }
  return parts;
};

export const renderShellBanners = (
  root: ShadowRoot,
  input: ShellBannerInput,
): void => {
  const banners = root.querySelector<HTMLElement>(".banners");
  if (banners === null) {
    return;
  }
  banners.innerHTML = bannerParts(input).join("");
};
