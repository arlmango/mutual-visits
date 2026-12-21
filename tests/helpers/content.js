// Полностью заполненный лист для тестов (в виде, в каком его присылает форма).
import { ALL_CRITERIA } from '../../src/domain/formTemplate.js';

export function fullContent(date = '2026-12-01') {
  return {
    general: {
      date, discipline: 'Базы данных NoSQL', group: 'SE-2301', topic: 'Агрегации', enrolled: '25', present: '22',
      lessonType: 'lecture', room: 'C1.2.240', timeFrom: '10:00', timeTo: '10:50',
    },
    purpose: { text: 'Плановое посещение', visitType: 'scheduled', otherText: '' },
    scores: Object.fromEntries(ALL_CRITERIA.map((c) => [c, '2'])),
    engagement: { level: 'active', activities: ['group', 'discussion'], activitiesOther: '' },
    practice: ['real_cases'],
    strengths: ['Чёткая структура', '', ''],
    recommendations: ['Больше рефлексии', '', ''],
    conclusion: 'C1',
  };
}
