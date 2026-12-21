// Структура листа наблюдения (раздел 5 ТЗ) и тексты трёх утверждённых языковых
// версий (RU / KZ / EN), перенесённые из DOCX-форм. Ответы в листах хранятся
// только кодами из этой структуры, тексты берутся из переводов шаблона.
// В RU-критерии P5 исправлена опечатка «результатов обучен.» → «результатов обучения».

export const LANGS = ['ru', 'kz', 'en'];

export const STRUCTURE = {
  lessonTypes: ['lecture', 'practical', 'laboratory'],
  visitTypes: ['scheduled', 'follow_up', 'after_comments', 'other'],
  scale: [0, 1, 2, 3],
  scoredSections: [
    { code: 'S3', criteria: ['P1', 'P2', 'P3', 'P4', 'P5'] },
    { code: 'S4', criteria: ['M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M7', 'M8'] },
    { code: 'S6', criteria: ['E1', 'E2', 'E3'] },
  ],
  engagementLevels: ['low', 'moderate', 'active', 'high'],
  activities: ['individual', 'pair', 'group', 'discussion', 'case', 'practical_lab', 'presentation', 'research', 'reflection', 'other'],
  practiceElements: ['real_cases', 'prof_tools', 'practical_tasks', 'industry_standards', 'research_question', 'data_analysis', 'evidence_reasoning'],
  maxListItems: 3,
  conclusions: ['C1', 'C2', 'C3', 'C4'],
};

export const ALL_CRITERIA = STRUCTURE.scoredSections.flatMap((s) => s.criteria);

const ru = {
  title: 'Форма контрольного посещения учебного занятия',
  sections: {
    S1: '1. Общая информация',
    S2: '2. Цель контрольного посещения',
    S3: '3. Планирование занятия и результаты обучения',
    S4: '4. Методы преподавания, организация учебной деятельности и управление занятием',
    S5: '5. Вовлеченность студентов и учебная активность',
    S5_1: '5.1 Общий уровень вовлеченности',
    S5_2: '5.2 Связь с профессиональной практикой / исследовательская составляющая',
    S6: '6. Учебная среда и взаимодействие',
    S7: '7. Сильные стороны посещенного занятия',
    S8: '8. Замечания и рекомендации',
    S9: '9. Итоговое заключение',
  },
  fields: {
    teacher: 'Преподаватель', date: 'Дата посещения', discipline: 'Дисциплина', group: 'Группа',
    students: 'Количество студентов по списку / присутствует', enrolled: 'По списку', present: 'Присутствует',
    lessonType: 'Вид занятия', room: 'Аудитория / формат', time: 'Время', topic: 'Тема занятия',
    purpose: 'Основание / цель посещения', visitType: 'Тип посещения', other: 'Иное',
    criterion: 'Критерий', activities: 'Наблюдаемые виды деятельности', practice: 'Наблюдаемые элементы',
    scale: 'Шкала оценивания',
    observerSignature: 'Подпись наблюдателя', teacherSignature: 'Подпись преподавателя',
  },
  lessonTypes: { lecture: 'Лекция', practical: 'Практическое', laboratory: 'Лабораторное' },
  visitTypes: { scheduled: 'Плановый контроль', follow_up: 'Повторный контроль', after_comments: 'Контроль по итогам замечаний', other: 'Иное' },
  scale: {
    0: 'отсутствует', 1: 'реализовано частично', 2: 'реализовано в достаточной степени', 3: 'реализовано на высоком уровне',
  },
  criteria: {
    P1: 'Тема и содержание занятия соответствуют рабочей программе / силлабусу.',
    P2: 'Цели и ожидаемые результаты занятия сформулированы, соответствуют содержанию занятия и доведены до студентов.',
    P3: 'Структура и логика занятия обеспечивают достижение заявленных результатов обучения.',
    P4: 'Учебные материалы и ресурсы соответствуют содержанию и целям занятия, подготовлены и доступны обучающимся.',
    P5: 'Задания и формы оценивания позволяют проверить достижение заявленных результатов обучения.',
    M1: 'Доступность, логичность и последовательность представления учебного материала',
    M2: 'Применение методов и технологий обучения, соответствующих целям и содержанию занятия',
    M3: 'Связь теоретического материала с практическими задачами и профессиональным контекстом',
    M4: 'Учет уровня подготовленности и образовательных потребностей студентов',
    M5: 'Использование цифровых и образовательных технологий',
    M6: 'Формирующее оценивание и предоставление конструктивной обратной связи',
    M7: 'Эффективное управление занятием: время, темп, ресурсы и организация учебного пространства.',
    M8: 'Рефлексия / подведение итогов занятия',
    E1: 'Уважительное и профессиональное взаимодействие преподавателя со студентами',
    E2: 'Создание психологически безопасной и поддерживающей учебной среды',
    E3: 'Поощрение активного участия, вопросов, инициативы и конструктивного обсуждения',
  },
  engagementLevels: { low: 'Низкий', moderate: 'Умеренный', active: 'Активный', high: 'Высокий' },
  activities: {
    individual: 'Индивидуальная работа', pair: 'Работа в парах', group: 'Групповая работа', discussion: 'Обсуждение',
    case: 'Решение кейсов', practical_lab: 'Практическая / лабораторная работа', presentation: 'Презентация',
    research: 'Исследовательская работа', reflection: 'Рефлексия', other: 'Иное',
  },
  practiceElements: {
    real_cases: 'Реальные кейсы', prof_tools: 'Профессиональные инструменты', practical_tasks: 'Практические задачи',
    industry_standards: 'Отраслевые стандарты', research_question: 'Исследовательский вопрос',
    data_analysis: 'Анализ данных / источников', evidence_reasoning: 'Доказательное рассуждение',
  },
  conclusions: {
    C1: 'Занятие соответствует установленным требованиям качества обучения.',
    C2: 'Имеются отдельные замечания; рекомендуется корректировка без повторного контрольного посещения.',
    C3: 'Требуется методическая поддержка и повторное контрольное посещение.',
    C4: 'Требуется рассмотрение на уровне школы.',
  },
};

const kz = {
  title: 'Оқу сабағын бақылау парағы',
  sections: {
    S1: '1. Жалпы ақпарат',
    S2: '2. Бақылау қатысуының мақсаты',
    S3: '3. Сабақты жоспарлау және оқу нәтижелері',
    S4: '4. Оқыту әдістері, оқу қызметін ұйымдастыру және сабақты басқару',
    S5: '5. Студенттердің қатысуы және оқу белсенділігі',
    S5_1: '5.1 Қатысудың жалпы деңгейі',
    S5_2: '5.2 Кәсіби практикамен байланыс / зерттеу құрамдасы',
    S6: '6. Оқу ортасы және өзара әрекеттесу',
    S7: '7. Бақыланған сабақтың күшті жақтары',
    S8: '8. Ескертулер мен ұсынымдар',
    S9: '9. Қорытынды тұжырым',
  },
  fields: {
    teacher: 'Оқытушы', date: 'Қатысу күні', discipline: 'Пән', group: 'Топ',
    students: 'Тізім бойынша студенттер саны / қатысқаны', enrolled: 'Тізім бойынша', present: 'Қатысқаны',
    lessonType: 'Сабақ түрі', room: 'Аудитория / формат', time: 'Уақыты', topic: 'Сабақ тақырыбы',
    purpose: 'Қатысудың негізі / мақсаты', visitType: 'Қатысу түрі', other: 'Басқа',
    criterion: 'Критерий', activities: 'Бақыланатын қызмет түрлері', practice: 'Бақыланатын элементтер',
    scale: 'Бағалау шкаласы',
    observerSignature: 'Бақылаушының қолы', teacherSignature: 'Оқытушының қолы',
  },
  lessonTypes: { lecture: 'Дәріс', practical: 'Практикалық сабақ', laboratory: 'Зертханалық сабақ' },
  visitTypes: { scheduled: 'Жоспарлы бақылау', follow_up: 'Қайталама бақылау', after_comments: 'Ескертулер нәтижелері бойынша бақылау', other: 'Басқа' },
  scale: {
    0: 'жоқ', 1: 'ішінара жүзеге асырылған', 2: 'жеткілікті деңгейде жүзеге асырылған', 3: 'жоғары деңгейде жүзеге асырылған',
  },
  criteria: {
    P1: 'Сабақтың тақырыбы мен мазмұны жұмыс бағдарламасына / силлабусқа сәйкес келеді.',
    P2: 'Сабақтың мақсаттары мен күтілетін нәтижелері тұжырымдалған, сабақ мазмұнына сәйкес келеді және студенттерге жеткізілген.',
    P3: 'Сабақтың құрылымы мен логикасы мәлімделген оқу нәтижелеріне қол жеткізуді қамтамасыз етеді.',
    P4: 'Оқу материалдары мен ресурстар сабақтың мазмұны мен мақсаттарына сәйкес келеді, алдын ала дайындалған және білім алушылар үшін қолжетімді.',
    P5: 'Тапсырмалар мен бағалау нысандары мәлімделген оқу нәтижелеріне қол жеткізуді тексеруге мүмкіндік береді.',
    M1: 'Оқу материалын ұсынудың түсініктілігі, қисындылығы және бірізділігі',
    M2: 'Сабақтың мақсаттары мен мазмұнына сәйкес келетін оқыту әдістері мен технологияларын қолдану',
    M3: 'Теориялық материалдың практикалық тапсырмалармен және кәсіби контекспен байланысы',
    M4: 'Студенттердің дайындық деңгейі мен білім беру қажеттіліктерін ескеру',
    M5: 'Цифрлық және білім беру технологияларын пайдалану',
    M6: 'Қалыптастырушы бағалау және сындарлы кері байланыс ұсыну',
    M7: 'Сабақты тиімді басқару: уақыт, қарқын, ресурстар және оқу кеңістігін ұйымдастыру.',
    M8: 'Рефлексия / сабақ қорытындысын шығару',
    E1: 'Оқытушы мен студенттер арасындағы өзара сыйластыққа негізделген кәсіби қарым-қатынас',
    E2: 'Психологиялық тұрғыдан қауіпсіз және қолдаушы оқу ортасын қалыптастыру',
    E3: 'Белсенді қатысуды, сұрақ қоюды, бастамашылдықты және сындарлы талқылауды ынталандыру',
  },
  engagementLevels: { low: 'Төмен', moderate: 'Орташа', active: 'Белсенді', high: 'Жоғары' },
  activities: {
    individual: 'Жеке жұмыс', pair: 'Жұптық жұмыс', group: 'Топтық жұмыс', discussion: 'Талқылау',
    case: 'Кейстерді шешу', practical_lab: 'Практикалық / зертханалық жұмыс', presentation: 'Презентация',
    research: 'Зерттеу жұмысы', reflection: 'Рефлексия', other: 'Басқа',
  },
  practiceElements: {
    real_cases: 'Нақты кейстер', prof_tools: 'Кәсіби құралдар', practical_tasks: 'Практикалық тапсырмалар',
    industry_standards: 'Салалық стандарттар', research_question: 'Зерттеу сұрағы',
    data_analysis: 'Деректерді / дереккөздерді талдау', evidence_reasoning: 'Дәлелді пайымдау',
  },
  conclusions: {
    C1: 'Сабақ оқыту сапасына қойылатын белгіленген талаптарға сәйкес келеді.',
    C2: 'Жекелеген ескертулер бар; қайталама бақылау қатысуынсыз түзету ұсынылады.',
    C3: 'Әдістемелік қолдау және қайталама бақылау қатысуы қажет.',
    C4: 'Мектеп деңгейінде қарау қажет.',
  },
};

const en = {
  title: 'Classroom Observation Form',
  sections: {
    S1: '1. General Information',
    S2: '2. Purpose of the Observation',
    S3: '3. Lesson Planning and Learning Outcomes',
    S4: '4. Teaching Methods, Organization of Learning Activities, and Lesson Management',
    S5: '5. Student Engagement and Learning Activity',
    S5_1: '5.1 Overall level of engagement',
    S5_2: '5.2 Connection to Professional Practice / Research Component',
    S6: '6. Learning Environment and Interaction',
    S7: '7. Strengths of the Observed Lesson',
    S8: '8. Comments and Recommendations',
    S9: '9. Final Conclusion',
  },
  fields: {
    teacher: 'Instructor', date: 'Observation date', discipline: 'Course / discipline', group: 'Group',
    students: 'Number of students enrolled / present', enrolled: 'Enrolled', present: 'Present',
    lessonType: 'Type of lesson', room: 'Room / format', time: 'Time', topic: 'Lesson topic',
    purpose: 'Reason / purpose of the observation', visitType: 'Observation type', other: 'Other',
    criterion: 'Criterion', activities: 'Observed activities', practice: 'Observed elements',
    scale: 'Rating scale',
    observerSignature: 'Observer’s signature', teacherSignature: 'Instructor’s signature',
  },
  lessonTypes: { lecture: 'Lecture', practical: 'Practical class', laboratory: 'Laboratory class' },
  visitTypes: { scheduled: 'Scheduled observation', follow_up: 'Follow-up observation', after_comments: 'Observation following previous comments', other: 'Other' },
  scale: {
    0: 'not demonstrated', 1: 'partially demonstrated', 2: 'demonstrated to an adequate extent', 3: 'demonstrated at a high level',
  },
  criteria: {
    P1: 'The topic and content of the lesson correspond to the course program / syllabus.',
    P2: 'The lesson objectives and expected learning outcomes are clearly formulated, align with the lesson content, and are communicated to students.',
    P3: 'The structure and flow of the lesson support the achievement of the stated learning outcomes.',
    P4: 'Learning materials and resources are aligned with the lesson content and objectives, are prepared in advance, and are accessible to students.',
    P5: 'Tasks and assessment methods make it possible to verify the achievement of the stated learning outcomes.',
    M1: 'Clarity, logic, and coherence in the presentation of learning material',
    M2: 'Use of teaching methods and technologies appropriate to the lesson objectives and content',
    M3: 'Connection of theoretical material with practical tasks and the professional context',
    M4: 'Consideration of students’ level of preparedness and educational needs',
    M5: 'Use of digital and educational technologies',
    M6: 'Formative assessment and provision of constructive feedback',
    M7: 'Effective lesson management: time, pace, resources, and organization of the learning environment.',
    M8: 'Reflection / lesson summary',
    E1: 'Respectful and professional interaction between the instructor and students',
    E2: 'Creation of a psychologically safe and supportive learning environment',
    E3: 'Encouragement of active participation, questions, initiative, and constructive discussion',
  },
  engagementLevels: { low: 'Low', moderate: 'Moderate', active: 'Active', high: 'High' },
  activities: {
    individual: 'Individual work', pair: 'Pair work', group: 'Group work', discussion: 'Discussion',
    case: 'Case analysis', practical_lab: 'Practical / laboratory work', presentation: 'Presentation',
    research: 'Research activity', reflection: 'Reflection', other: 'Other',
  },
  practiceElements: {
    real_cases: 'Real-world cases', prof_tools: 'Professional tools', practical_tasks: 'Practical tasks',
    industry_standards: 'Industry standards', research_question: 'Research question',
    data_analysis: 'Data / source analysis', evidence_reasoning: 'Evidence-based reasoning',
  },
  conclusions: {
    C1: 'The lesson meets the established teaching quality requirements.',
    C2: 'There are individual comments; adjustments are recommended without a follow-up observation.',
    C3: 'Methodological support and a follow-up observation are required.',
    C4: 'Review at the School level is required.',
  },
};

export const TRANSLATIONS = { ru, kz, en };

/** Начальная (версия 1) запись шаблона для коллекции templates. */
export function initialTemplateDoc() {
  return {
    code: 'observation',
    version: 1,
    status: 'published',
    structure: STRUCTURE,
    translations: structuredClone(TRANSLATIONS),
    createdAt: new Date(),
    publishedAt: new Date(),
  };
}
