import { addDuration } from '../domain/subscription-dates.ts'

export type CalendarEvent = { id: string; date: string; instant?: string; label: string; reference: string; type: string }

export function monthBounds(month: string) {
  const start = month + '-01'
  return { start, end: addDuration(start, 1, 'month') }
}

export function monthDays(month: string) {
  const { start, end } = monthBounds(month)
  const offset = (new Date(start + 'T00:00:00Z').getUTCDay() + 6) % 7
  const days: (string | null)[] = Array.from({ length: offset }, () => null)
  for (let day = start; day < end; day = addDuration(day, 1, 'day')) days.push(day)
  return days
}

function escapeIcs(value: string) {
  return value.replaceAll('\\', '\\\\').replace(/\r?\n|\r/g, '\\n').replace(/[,;]/g, char => '\\' + char)
}

function fold(line: string) {
  const result: string[] = []
  const encoder = new TextEncoder()
  let current = ''
  let count = 0
  for (const char of line) {
    const size = encoder.encode(char).length
    if (count + size > 75) { result.push(current); current = ' '; count = 1 }
    current += char
    count += size
  }
  return [...result, current].join('\r\n')
}

function compact(value: string) {
  return value.replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
}

export function calendarFile(items: CalendarEvent[], generatedAt: string) {
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Streaming by Ivanovich//Subscription Manager//FR', 'CALSCALE:GREGORIAN',
    ...items.flatMap(item => [
      'BEGIN:VEVENT', `UID:${item.id}@ivanovich.local`, `DTSTAMP:${compact(generatedAt)}`,
      item.instant ? `DTSTART:${compact(new Date(item.instant).toISOString())}` : `DTSTART;VALUE=DATE:${compact(item.date)}`,
      `SUMMARY:${escapeIcs(item.label + ' · ' + item.reference)}`, 'END:VEVENT',
    ]),
    'END:VCALENDAR',
  ].map(fold).join('\r\n') + '\r\n'
}

export function whatsappUrl(phone: string, body: string) {
  if (!/^\+[1-9][0-9]{6,14}$/.test(phone)) return undefined
  return `https://wa.me/${phone.slice(1)}?text=${encodeURIComponent(body)}`
}

export function downloadText(name: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function fillTemplate(template: string, values: { customer: string; service: string; expiration: string; duration: string }) {
  const placeholders: Record<string, string> = {
    '[Nom du client]': values.customer, '[Service]': values.service,
    '[Date d’expiration]': values.expiration.split('-').reverse().join('/'), '[Durée]': values.duration,
  }
  return template.replace(/\[(?:Nom du client|Service|Date d’expiration|Durée)\]/g, key => placeholders[key] ?? key)
}
