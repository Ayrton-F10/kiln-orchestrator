export const dashboardApi = (path: `/api/${string}`): string => {
  const base = new URL("./", document.baseURI);
  return `${base.pathname.slice(0, -1)}${path}`;
};
