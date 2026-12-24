// Календарный день и время в часовом поясе университета. В базе всё хранится в UTC,
// но «сегодня», рабочие дни и показ времени считаются по местному времени.
import { config } from './config.js';

const fmt = new Intl.DateTimeFormat('sv-SE', {
  timeZone: config.timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
});

/** 2026-12-24 01:30:00 */
export const localDateTime = (d = new Date()) => fmt.format(new Date(d));
/** 2026-12-24 */
export const localDay = (d = new Date()) => localDateTime(d).slice(0, 10);
/** Сегодняшнее число как UTC-полночь — в таком виде хранятся даты посещений и периодов. */
export const today = () => new Date(`${localDay()}T00:00:00.000Z`);
