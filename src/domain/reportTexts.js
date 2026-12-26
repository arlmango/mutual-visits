// Тексты общего отчёта (ru/kz/en). Структура разделов повторяет краткий отчёт школы:
// общая информация, количественные показатели, качественный анализ, выводы, предложения.
const TEXTS = {
  ru: {
    s1: '1. Общая информация', s2: '2. Количественные показатели', s3: '3. Качественный анализ', s31: '3.1. Показатели качества занятий',
    s32: '3.2. Положительные стороны', s33: '3.3. Выявленные проблемы', s4: '4. Выводы', s5: '5. Предложения', app: 'Приложение. {title}',
    indicator: 'Показатель', value: 'Значение', teachers: 'Преподавателей в отчёте', covered: 'Охват посещениями', planned: 'Запланировано посещений (норма × преподаватели)',
    held: 'Проведено в эти семестры', plan_done: 'Выполнение плана (сверх нормы не засчитывается)', forms: 'Подтверждено листов за период отчёта',
    lesson_types: 'Виды занятий', visit_types: 'Типы посещений', col_share: 'Оценки 2–3', col_avg: 'Средний',
    share_note: 'Доля оценок 2–3 — листы, где критерий реализован в достаточной степени или на высоком уровне.',
    top_criteria: 'Критерии с самыми высокими баллами', low_criteria: 'Критерии с самыми низкими баллами', criterion: '{text} ({code}): {avg} из 3, оценки 2 и 3 в {p}% листов.',
    from_strengths: 'Что отмечали наблюдатели', from_recs: 'Что рекомендовали наблюдатели', times: 'листов: {n}', best: 'Занятия с самыми высокими оценками', best_item: '{name}, «{discipline}»{topic}: средний балл {avg} из 3.', best_topic: ', тема «{topic}»',
    behind: 'Не выполнили норму проведённых посещений ({n} из {t}): {names}.', more: 'и ещё {n}',
    f_coverage: 'Посещены {a} из {b} преподавателей ({p}%).', f_plan: 'План проведения посещений выполнен на {p}%: {a} из {b}.',
    f_ok: 'Соответствуют требованиям без замечаний (C1): {n} из {t} занятий ({p}%).',
    f_strong: 'Самый высокий балл — {avg} из 3: {code}, «{text}».', f_weak: 'Самый низкий балл — {avg} из 3: {code}, «{text}».',
    f_revisit: 'Листов с заключением C3 или C4: {n}.', f_overdue: 'Просрочено согласование листов: {n}.',
    p_note: 'Предложения составлены автоматически по данным отчёта. Перед утверждением их нужно проверить и дополнить.',
    p_plan: 'Обеспечить проведение посещений преподавателями, которые не выполнили норму. Их число: {n}.',
    p_cover: 'Запланировать посещения занятий преподавателей, у которых ещё никто не был. Их число: {n}.',
    p_seminar: 'Провести методический семинар по критериям с самыми низкими баллами: {codes}.', p_share: 'Пригласить поделиться опытом преподавателей с самыми высокими оценками: {names}.',
    p_revisit: 'Назначить повторные посещения или рассмотреть на уровне школы листы с заключением C3 и C4: {n}.', p_overdue: 'Завершить согласование просроченных листов: {n}.', p_none: 'По данным отчёта срочных мер не требуется.',
    matrix_note: 'Строка — кто посещал, столбец — кого посетили. Номера столбцов те же, что у строк.',
  },
  kz: {
    s1: '1. Жалпы ақпарат', s2: '2. Сандық көрсеткіштер', s3: '3. Сапалық талдау', s31: '3.1. Сабақ сапасының көрсеткіштері',
    s32: '3.2. Жағымды жақтары', s33: '3.3. Анықталған мәселелер', s4: '4. Қорытындылар', s5: '5. Ұсыныстар', app: 'Қосымша. {title}',
    indicator: 'Көрсеткіш', value: 'Мәні', teachers: 'Есептегі оқытушылар саны', covered: 'Қатысумен қамту', planned: 'Жоспарланған қатысулар (норма × оқытушылар)',
    held: 'Осы семестрлерде өткізілді', plan_done: 'Жоспардың орындалуы (нормадан артығы есептелмейді)', forms: 'Есеп кезеңінде расталған парақтар',
    lesson_types: 'Сабақ түрлері', visit_types: 'Қатысу түрлері', col_share: '2–3 бағалары', col_avg: 'Орташа',
    share_note: '2–3 бағаларының үлесі — критерий жеткілікті немесе жоғары деңгейде жүзеге асырылған парақтар.',
    top_criteria: 'Ең жоғары балл алған критерийлер', low_criteria: 'Ең төмен балл алған критерийлер', criterion: '{text} ({code}): 3-тен {avg}, 2 мен 3 бағалары парақтардың {p}%-ында.',
    from_strengths: 'Бақылаушылар нені атап өтті', from_recs: 'Бақылаушылар нені ұсынды', times: 'парақтар: {n}', best: 'Ең жоғары бағаланған сабақтар', best_item: '{name}, «{discipline}»{topic}: орташа балл 3-тен {avg}.', best_topic: ', тақырыбы «{topic}»',
    behind: 'Қатысу нормасын орындамағандар ({t} ішінен {n}): {names}.', more: 'және тағы {n}',
    f_coverage: 'Қамтылған оқытушылар: {b} ішінен {a} ({p}%).', f_plan: 'Қатысулар жоспары {p}% орындалды: {b} ішінен {a}.',
    f_ok: 'Талаптарға ескертусіз сәйкес (C1) сабақтар: {t} ішінен {n} ({p}%).',
    f_strong: 'Ең жоғары балл — 3-тен {avg}: {code}, «{text}».', f_weak: 'Ең төмен балл — 3-тен {avg}: {code}, «{text}».',
    f_revisit: 'C3 немесе C4 қорытындысы бар парақтар: {n}.', f_overdue: 'Келісу мерзімі өткен парақтар: {n}.',
    p_note: 'Ұсыныстар есеп деректері бойынша автоматты түрде жасалды. Бекітер алдында оларды тексеріп, толықтыру қажет.',
    p_plan: 'Норманы орындамаған оқытушылардың қатысуларын қамтамасыз ету. Олардың саны: {n}.',
    p_cover: 'Сабағына әлі ешкім қатыспаған оқытушыларға қатысуды жоспарлау. Олардың саны: {n}.',
    p_seminar: 'Ең төмен балл алған критерийлер бойынша әдістемелік семинар өткізу: {codes}.', p_share: 'Ең жоғары бағаланған оқытушыларды тәжірибе бөлісуге шақыру: {names}.',
    p_revisit: 'C3 және C4 қорытындысы бар парақтар бойынша қайта қатысуды тағайындау немесе мектеп деңгейінде қарау: {n}.', p_overdue: 'Мерзімі өткен парақтарды келісуді аяқтау: {n}.', p_none: 'Есеп деректері бойынша шұғыл шаралар қажет емес.',
    matrix_note: 'Жол — кім қатысты, баған — кімнің сабағына қатысты. Бағандардың нөмірлері жолдардікімен бірдей.',
  },
  en: {
    s1: '1. General information', s2: '2. Quantitative indicators', s3: '3. Qualitative analysis', s31: '3.1. Lesson quality indicators',
    s32: '3.2. Strengths', s33: '3.3. Issues identified', s4: '4. Conclusions', s5: '5. Proposals', app: 'Appendix. {title}',
    indicator: 'Indicator', value: 'Value', teachers: 'Teachers in the report', covered: 'Teachers observed', planned: 'Planned observations (norm × teachers)',
    held: 'Held in those semesters', plan_done: 'Plan fulfilment (visits above the norm are not counted)', forms: 'Forms confirmed in the report period',
    lesson_types: 'Lesson types', visit_types: 'Observation types', col_share: 'Scores 2–3', col_avg: 'Average',
    share_note: 'Share of scores 2–3: forms where the criterion was met to an adequate extent or at a high level.',
    top_criteria: 'Criteria with the highest scores', low_criteria: 'Criteria with the lowest scores', criterion: '{text} ({code}): {avg} out of 3, scores of 2 and 3 in {p}% of forms.',
    from_strengths: 'What observers noted', from_recs: 'What observers recommended', times: 'forms: {n}', best: 'Lessons with the highest scores', best_item: '{name}, “{discipline}”{topic}: average {avg} out of 3.', best_topic: ', topic “{topic}”',
    behind: 'Below the norm of conducted observations ({n} of {t}): {names}.', more: 'and {n} more',
    f_coverage: '{a} of {b} teachers were observed ({p}%).', f_plan: 'The observation plan is {p}% fulfilled: {a} of {b}.',
    f_ok: '{n} of {t} lessons met the requirements without remarks (C1, {p}%).',
    f_strong: 'Highest score, {avg} out of 3: {code}, “{text}”.', f_weak: 'Lowest score, {avg} out of 3: {code}, “{text}”.',
    f_revisit: 'Forms concluded C3 or C4: {n}.', f_overdue: 'Forms with overdue approval: {n}.',
    p_note: 'These proposals were generated automatically from the report data. Review and complete them before approval.',
    p_plan: 'Ensure that teachers below the norm conduct their observations. Number of teachers: {n}.',
    p_cover: 'Schedule observations for teachers nobody has observed yet. Number of teachers: {n}.',
    p_seminar: 'Hold a methodology seminar on the criteria with the lowest scores: {codes}.', p_share: 'Invite the teachers with the highest scores to share their practice: {names}.',
    p_revisit: 'Schedule follow-up observations or a school-level review for forms concluded C3 and C4: {n}.', p_overdue: 'Complete the overdue approvals: {n}.', p_none: 'The report data does not call for urgent action.',
    matrix_note: 'Row: who observed. Column: who was observed. Column numbers match the row numbers.',
  },
};

export const REPORT_KEYS = Object.fromEntries(Object.entries(TEXTS).map(([l, o]) => [l, Object.keys(o)]));

export function rt(lang, key, params = {}) {
  const s = TEXTS[lang]?.[key] ?? TEXTS.ru[key] ?? key;
  return s.replace(/\{(\w+)\}/g, (_, k) => params[k] ?? '');
}
