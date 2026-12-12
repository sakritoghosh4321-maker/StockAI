export function formatNumber(value) {
  if (value === null || value === undefined || value === "") {
    return "N/A";
  }

  const number = Number(value);

  if (!Number.isFinite(number)) return "N/A";

  return number.toLocaleString("en-IN", {
    maximumFractionDigits: 2,
  });
}

export function formatPercent(value) {
  const formatted = formatNumber(value);
  return formatted === "N/A" ? "N/A" : `${formatted}%`;
}

export function formatDate(value) {
  if (!value) return "N/A";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "N/A";

  return date.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}
