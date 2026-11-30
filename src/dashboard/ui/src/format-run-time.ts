const dateFormat = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

const shortDate = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
});

export const formatRunDay = (value: string): string => {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? shortDate.format(date) : "Unknown";
};

export const formatRunDate = (value: string): string => {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? dateFormat.format(date) : "Unknown";
};

export const formatDuration = (
  start: string,
  end: string | undefined,
  now = Date.now(),
): string => {
  const milliseconds =
    (end === undefined ? now : Date.parse(end)) - Date.parse(start);
  if (!Number.isFinite(milliseconds) || milliseconds < 0) {
    return "Unknown";
  }
  const seconds = Math.floor(milliseconds / 1000);
  if (seconds < 60) {
    return `${seconds}s`;
  }
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    return `${minutes}m ${seconds % 60}s`;
  }
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
};
