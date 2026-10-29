import { describe, expect, it } from 'vitest';
import { parseAbsenceText } from './absenceText';

// Thursday 29 October 2026.
const TODAY = '2026-10-29';
const read = (text: string) => parseAbsenceText(text, TODAY);

describe('parseAbsenceText', () => {
  it.each([
    ['Estoy enfermo, no puedo ir hoy', '2026-10-29', '2026-10-29'],
    ['no puedo ir hoy ni mañana', '2026-10-29', '2026-10-30'],
    ['Me levanté con fiebre esta mañana', '2026-10-29', '2026-10-29'],
    ['mañana no voy, tengo migraña', '2026-10-30', '2026-10-30'],
    ['pasado mañana tengo cirugía', '2026-10-31', '2026-10-31'],
    ['enfermo hasta el viernes', '2026-10-29', '2026-10-30'],
    ['sick until Monday', '2026-10-29', '2026-11-02'],
    ["I won't make it to work until Friday", '2026-10-29', '2026-10-30'],
    ['sick today and tomorrow', '2026-10-29', '2026-10-30'],
    ['out for 3 days', '2026-10-29', '2026-10-31'],
    ['tres días de reposo', '2026-10-29', '2026-10-31'],
    ['no voy el lunes', '2026-11-02', '2026-11-02'],
    ['sick on 5/11 and 6/11', '2026-11-05', '2026-11-06'],
    ['enferma el 5 de noviembre', '2026-11-05', '2026-11-05'],
    ['off sick Nov 5th', '2026-11-05', '2026-11-05'],
    ['out the rest of the week', '2026-10-29', '2026-11-01'],
  ])('%s', (text, from, to) => {
    expect(read(text)).toEqual({ from, to, confident: true });
  });

  it('assumes today, without confidence, when no day is mentioned', () => {
    expect(read('Me siento mal')).toEqual({ from: TODAY, to: TODAY, confident: false });
  });
});
