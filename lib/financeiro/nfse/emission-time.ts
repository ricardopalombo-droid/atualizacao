// Explicit fiscal timezone, independent of the host's timezone. Keep the real
// instant: changing the offset must not subtract three hours a second time.
export function dpsEmissionTime(now: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", timeZoneName: "longOffset" }).formatToParts(now)
  const value = (name: Intl.DateTimeFormatPartTypes) => parts.find(p => p.type === name)!.value
  const offset = value("timeZoneName").replace("GMT", "") || "+00:00"
  return `${value("year")}-${value("month")}-${value("day")}T${value("hour")}:${value("minute")}:${value("second")}${offset}`
}
