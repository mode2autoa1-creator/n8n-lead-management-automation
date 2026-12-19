'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const {
  parseLeadEmail, parseManualLead, buildCard, parseCallback, resolveClaim, buildDigest, buildAlert, buildReminder,
} = require('../src/lead-queue-logic');

const sample = {
  subject: 'Новая заявка с сайта Solution Studio: Інше',
  text: [
    'Имя: Тест Тестович',
    'Контакт: test@example.com',
    'Услуга: Інше',
    '',
    'Сообщение:',
    'Нужна форма <заявки> & очередь.',
    '',
    '  Вторая строка.',
    'Страница: часть сообщения',
    '',
    'Форма: popup',
    'Страница: https://example.com/ua/',
    'Согласие с Privacy Policy: да',
  ].join('\n'),
  receivedAt: '2026-11-27T09:00:00Z',
};

test('разбирает письмо по образцу, включая поля и многострочное сообщение', () => {
  const lead = parseLeadEmail(sample);
  assert.match(lead.leadId, /^[A-Za-z0-9-]{1,24}$/);
  assert.deepEqual(lead, {
    ok: true,
    leadId: lead.leadId,
    receivedAt: '2026-11-27T09:00:00.000Z',
    name: 'Тест Тестович',
    contact: 'test@example.com',
    contactType: 'email',
    service: 'Інше',
    message: 'Нужна форма <заявки> & очередь.\n\n  Вторая строка.\nСтраница: часть сообщения',
    form: 'popup',
    pageUrl: 'https://example.com/ua/',
    lang: 'uk',
    consent: true,
    errors: [],
  });
});

test('распознаёт email, телефон, ник и ссылку Telegram и неизвестный контакт', () => {
  for (const [contact, expected] of [
    ['test@example.com', 'email'],
    ['+380 (00) 000-00-00', 'phone'],
    ['@test_queue', 'telegram'],
    ['https://t.me/test_queue', 'telegram'],
    ['Через форму', 'other'],
  ]) {
    const lead = parseLeadEmail({ ...sample, text: sample.text.replace('test@example.com', contact) });
    assert.equal(lead.contact, contact);
    assert.equal(lead.contactType, expected, contact);
  }
});

test('читает CRLF, пробелы вокруг подписей и русский URL с /ua/ в параметре', () => {
  const lead = parseLeadEmail({
    ...sample,
    subject: '  ' + sample.subject + '  ',
    text: sample.text
      .replace('Имя:', '  Имя \t:  ')
      .replace('Форма: popup', '\tФорма \t:  contacts  ')
      .replace('https://example.com/ua/', 'https://example.com/?next=/ua/')
      .replace('Privacy Policy: да', 'Privacy Policy: НЕТ')
      .replaceAll('\n', '\r\n'),
  });
  assert.deepEqual(lead.errors, []);
  assert.equal(lead.name, 'Тест Тестович');
  assert.equal(lead.lang, 'ru');
  assert.equal(lead.form, 'contacts');
  assert.equal(lead.consent, false);
});

test('отклоняет пустую и постороннюю тему и сообщает об отсутствующих полях', () => {
  for (const subject of ['', 'Re: ' + sample.subject]) {
    const lead = parseLeadEmail({ ...sample, subject });
    assert.equal(lead.ok, false);
    assert.equal(lead.leadId, null);
    assert.equal(lead.errors[0], 'Тема має починатися з «Новая заявка с сайта».');
  }
  const badLead = parseLeadEmail({ ...sample, text: 'Сообщение: проба', receivedAt: null });
  assert.equal(badLead.ok, false);
  assert.deepEqual(badLead.errors, [
    'Некоректний час отримання листа.',
    'Після повідомлення очікується поле «Форма».',
    'Немає значення поля «Імʼя».',
    'Немає значення поля «Контакт».',
    'Немає значення поля «Послуга».',
    'Немає значення поля «Форма».',
    'Немає значення поля «Сторінка».',
    'Немає значення поля «Згода з політикою конфіденційності».',
  ]);
});

test('локализует ошибки письма, сохраняя русские подписи и допустимые значения входа', () => {
  const text = sample.text
    .replace('Имя: Тест Тестович', 'Имя: Тест Тестович\nИмя: Тест Тестович')
    .replace('Форма: popup', 'Форма: popup\nСообщение: Тест\nФорма: popup')
    .replace('https://example.com/ua/', 'тест')
    .replace('Privacy Policy: да', 'Privacy Policy: так');
  assert.deepEqual(parseLeadEmail({ ...sample, text }).errors, [
    'Поле «Імʼя» вказано двічі.',
    'Поле «Повідомлення» вказано двічі.',
    'Поле «Форма» вказано двічі.',
    'Згода має містити значення «да» або «нет».',
    'Некоректна адреса сторінки.',
  ]);
  const withoutRussianLabel = sample.text
    .replace('Сообщение:', 'Повідомлення:')
    .replace('Страница: часть сообщения', 'Тест');
  assert.deepEqual(parseLeadEmail({ ...sample, text: withoutRussianLabel }).errors, [
    'Немає поля «Повідомлення».',
  ]);
});

test('сохраняет leadId при повторе, CRLF и эквивалентном времени', () => {
  const { leadId } = parseLeadEmail(sample);
  assert.equal(parseLeadEmail({ ...sample }).leadId, leadId);
  assert.equal(parseLeadEmail({ ...sample, text: sample.text.replaceAll('\n', '\r\n') }).leadId, leadId);
  assert.equal(parseLeadEmail({ ...sample, receivedAt: '2026-11-27T11:00:00+02:00' }).leadId, leadId);
  assert.notEqual(parseLeadEmail({ ...sample, text: sample.text.replace('popup', 'contacts') }).leadId, leadId);
  assert.notEqual(parseLeadEmail({ ...sample, receivedAt: '2026-11-27T09:01:00Z' }).leadId, leadId);
});

test('формирует кнопки всех состояний с короткими callback_data и HTML-экранированием', () => {
  const lead = { ...parseLeadEmail(sample), leadId: 'a'.repeat(24), contact: '<тест & контакт>' };
  const card = buildCard(lead, 'new');
  assert.match(card.text, /Нужна форма &lt;заявки&gt; &amp; очередь\./);
  assert.match(card.text, /Контакт: &lt;тест &amp; контакт&gt;/);
  assert.equal(card.inlineKeyboard.length, 1);
  assert.deepEqual(card.inlineKeyboard[0].map(({ text }) => text), ['Беру', 'Дубль/спам', 'Відповів']);
  for (const [index, action] of ['take', 'dup', 'done'].entries()) {
    const data = card.inlineKeyboard[0][index].callback_data;
    assert.equal(data, action + ':' + lead.leadId);
    assert.ok(Buffer.byteLength(data, 'utf8') <= 64);
    assert.deepEqual(parseCallback(data), { action, leadId: lead.leadId });
  }
  const taken = buildCard(lead, { status: 'taken', takenBy: 'Тест <1>', takenAt: sample.receivedAt });
  assert.match(taken.text, /Взяв заявку · Тест &lt;1&gt; · 2026-11-27T09:00:00Z/);
  assert.deepEqual(taken.inlineKeyboard, [[card.inlineKeyboard[0][2]]]);
  for (const [status, label] of [['duplicate', 'Дубль/спам'], ['replied', 'Відповів']]) {
    const closed = buildCard(lead, status);
    assert.ok(closed.text.startsWith(label + '\n'));
    assert.deepEqual(closed.inlineKeyboard, []);
  }
});

test('сокращает карточку после 3500 без разрыва эмодзи и HTML-сущностей', () => {
  const lead = { ...parseLeadEmail(sample), message: '' };
  const header = buildCard(lead, 'new').text;
  const suffix = '\n… [текст скорочено]';
  lead.message = 'я'.repeat(3500 - header.length);
  assert.equal(buildCard(lead, 'new').text, header + lead.message);
  const prefix = 'я'.repeat(3500 - header.length - suffix.length - 2);
  lead.message = prefix + '&😀' + '<'.repeat(3500);
  const { text } = buildCard(lead, 'new');
  assert.equal(text, header + prefix + '&amp;' + suffix);
  assert.ok(text.isWellFormed());
});

test('отклоняет мусорные callback_data', () => {
  for (const bad of [null, 10, '', 'go:A-1', 'take:', 'dup:А', 'done:A:B', 'take:A\n', ' take:A', 'take:' + 'A'.repeat(25)]) {
    assert.equal(parseCallback(bad), null, String(bad));
  }
  assert.deepEqual(parseCallback('take:A-1'), { action: 'take', leadId: 'A-1' });
});

test('выбирает победителя по rowIndex среди пяти нажатий и учитывает повторное нажатие', () => {
  const rows = [
    { rowIndex: 10, leadId: 'A', action: 'take', userId: 1, userName: 'Тест 1', clickAt: '2026-11-27T09:06:00Z' },
    { rowIndex: 11, leadId: 'A', action: 'take', userId: 2, clickAt: '2026-11-27T09:01:00Z' },
    { rowIndex: 12, leadId: 'A', action: 'take', userId: 3, clickAt: '2026-11-27T09:03:00Z' },
    { rowIndex: 13, leadId: 'A', action: 'take', userId: 1, clickAt: '2026-11-27T09:02:00Z' },
    { rowIndex: 14, leadId: 'A', action: 'take', userId: 4, clickAt: '2026-11-27T09:05:00Z' },
  ];
  const otherRows = [
    { rowIndex: 2, leadId: 'B', action: 'take', userId: 5 },
    { rowIndex: 3, leadId: 'A', action: 'done', userId: 2 },
    { rowIndex: 'bad', leadId: 'A', action: 'take', userId: 2 },
  ];
  const result = resolveClaim([...rows.toReversed(), ...otherRows], 'A');
  assert.deepEqual(result.winner, { userId: 1, userName: 'Тест 1', clickAt: rows[0].clickAt, rowIndex: 10 });
  assert.equal(result.attempts, 5);
  assert.equal(result.isFirst(rows[3].userId), true);
  assert.equal(result.isFirst('1'), true);
  assert.equal(result.isFirst(2), false);
});

test('возвращает отсутствие победителя для пустого журнала и чужой заявки', () => {
  for (const rows of [[], [{ rowIndex: 2, leadId: 'B', action: 'take', userId: 1 }]]) {
    const { winner, attempts, isFirst } = resolveClaim(rows, 'A');
    assert.equal(winner, null);
    assert.equal(attempts, 0);
    assert.equal(isFirst(1), false);
    assert.equal(isFirst(null), false);
  }
});

const now = '2026-11-27T12:00:00Z';

test('показывает пустой период и null для отсутствующих замеров', () => {
  const digest = buildDigest({ leads: [], claims: [], now });
  assert.equal(digest.text, 'За останні 24 години заявок не було.');
  assert.doesNotMatch(digest.text, /NaN/);
  assert.deepEqual(digest.stats, {
    received: 0, taken: 0, replied: 0, duplicates: 0,
    medianMinutes: null, maxMinutes: null, overdueLeadIds: [],
  });
});

test('считает дневную когорту, уникальные действия, задержки победителей и открытые заявки за пределами SLA', () => {
  const leads = [
    ['A', '2026-11-27T09:00:00Z'],
    ['B', '2026-11-27T10:00:00Z'],
    ['C', '2026-11-27T10:30:00Z'],
    ['D', '2026-11-27T10:59:00Z'],
    ['E', '2026-11-27T11:00:00Z'],
    ['F', '2026-11-26T12:00:00Z'],
    ['OLD', '2026-11-26T11:59:00Z'],
    ['FUTURE', '2026-11-27T12:01:00Z'],
  ].map(([leadId, receivedAt]) => ({ leadId, receivedAt }));
  const claims = [
    ['A', 'take', '2026-11-27T09:10:00Z', '2'],
    ['A', 'take', '2026-11-27T09:01:00Z', 3],
    ['A', 'done', '2026-11-27T09:20:00Z', 4],
    ['A', 'done', '2026-11-27T09:21:00Z', 5],
    ['B', 'take', '2026-11-27T10:20:30Z', 6],
    ['C', 'dup', '2026-11-27T10:35:00Z', 7],
    ['F', 'take', '2026-11-26T11:58:00Z', 8],
    ['FUTURE', 'done', '2026-11-27T12:02:00Z', 9],
  ].map(([leadId, action, clickAt, rowIndex]) => ({ leadId, action, clickAt, rowIndex }));
  const digest = buildDigest({ leads, claims: claims.toReversed(), now });
  assert.deepEqual(digest.stats, {
    received: 6, taken: 3, replied: 1, duplicates: 1,
    medianMinutes: 15.25, maxMinutes: 20.5, overdueLeadIds: ['D', 'OLD'],
  });
  assert.equal(digest.text, [
    'Заявки за останні 24 години',
    'Прийшло: 6 · Взято: 3 · Відповів: 1',
    'Дублі/спам: 1',
    'До взяття, медіана / максимум (хв): 15.25 / 20.5',
    'Без взяття довше 60 хв: D, OLD',
  ].join('\n'));
  assert.deepEqual(buildDigest({ leads, claims, now, slaMinutes: 90 }).stats.overdueLeadIds, ['OLD']);
});

test('пять функций работают по отдельности без модулей и Node-глобалов', () => {
  const lead = parseLeadEmail(sample);
  const scenarios = [
    [parseLeadEmail, sample],
    [buildCard, lead, 'new'],
    [parseCallback, 'take:A'],
    [resolveClaim, [], 'A'],
    [buildDigest, { leads: [], claims: [], now }],
  ];
  for (const [fn, ...args] of scenarios) {
    const output = runInNewContext('(' + fn.toString() + ')(...args)', { args });
    assert.equal(JSON.stringify(output), JSON.stringify(fn(...args)), fn.name);
  }
});

const manualInput = {
  text: '/lead Тест Тестович, test@example.com, Нужна очередь, форма и отчёт',
  receivedAt: sample.receivedAt,
};

test('разбирает /lead и /lead@bot, сохраняя запятые и разрешая пустое сообщение', () => {
  const lead = parseManualLead(manualInput);
  assert.match(lead.leadId, /^[A-Za-z0-9-]{1,24}$/);
  assert.deepEqual(lead, {
    ok: true, leadId: lead.leadId, receivedAt: '2026-11-27T09:00:00.000Z',
    name: 'Тест Тестович', contact: 'test@example.com', contactType: 'email',
    service: '', message: 'Нужна очередь, форма и отчёт', form: 'manual',
    pageUrl: '', lang: 'ru', consent: false, errors: [],
  });
  const empty = parseManualLead({ ...manualInput, text: '/lead@bot Тест Тестович, +380000000000,' });
  assert.equal(empty.ok, true);
  assert.equal(empty.contactType, 'phone');
  assert.equal(empty.message, '');
});

test('читает ручные поля в любом порядке с CRLF и распознаёт украинские буквы', () => {
  const text = [
    '  сОоБщЕнИе : Потрібна черга',
    '  і нагадування.',
    'кОнТаКт: @test_user',
    'услуга: Автоматизація',
    'ИМЯ: Тест Тестович',
  ].join('\r\n');
  const lead = parseManualLead({ ...manualInput, text });
  assert.equal(lead.ok, true);
  assert.equal(lead.lang, 'uk');
  assert.equal(lead.service, 'Автоматизація');
  assert.equal(lead.message, 'Потрібна черга\n  і нагадування.');
  assert.equal(lead.name, 'Тест Тестович');
  assert.equal(lead.contact, '@test_user');
  const empty = parseManualLead({ ...manualInput, text: 'Сообщение:\nИмя: Тест Тестович\nКонтакт: @test_user' });
  assert.equal(empty.ok, true);
  assert.equal(empty.message, '');
});

test('сообщает об отсутствии обязательных полей и некорректном времени', () => {
  for (const [text, label] of [
    ['/lead Тест Тестович, , Нужна очередь', 'Контакт'],
    ['Имя: Тест Тестович\nСообщение: Нужна очередь', 'Контакт'],
    ['/lead , test@example.com, Нужна очередь', 'Імʼя'],
  ]) {
    const lead = parseManualLead({ ...manualInput, text });
    assert.equal(lead.ok, false);
    assert.equal(lead.leadId, null);
    assert.deepEqual(lead.errors, ['Немає значення поля «' + label + '».']);
  }
  const invalidTime = parseManualLead({ ...manualInput, receivedAt: null });
  assert.equal(invalidTime.ok, false);
  assert.deepEqual(invalidTime.errors, ['Некоректний час отримання заявки.']);
});

test('читает украинскую и смешанную формы с обоими апострофами и любым регистром', () => {
  for (const [nameLabel, serviceLabel, messageLabel] of [
    ['ІМʼЯ', 'пОсЛуГа', 'ПОВІДОМЛЕННЯ'],
    ["іМ'я", 'Услуга', 'ПОВІДОМЛЕННЯ'],
    ['Имя', 'ПОСЛУГА', 'Сообщение'],
  ]) {
    const text = [
      messageLabel + ': Потрібна черга',
      '  і нагадування.',
      'Деталі: тест',
      serviceLabel + ': Автоматизація',
      nameLabel + ': Тест Тестович',
      'кОнТаКт: @test_user',
    ].join('\r\n');
    const lead = parseManualLead({ ...manualInput, text });
    assert.equal(lead.ok, true, text);
    assert.equal(lead.name, 'Тест Тестович');
    assert.equal(lead.contact, '@test_user');
    assert.equal(lead.service, 'Автоматизація');
    assert.equal(lead.message, 'Потрібна черга\n  і нагадування.\nДеталі: тест');
    assert.equal(lead.lang, 'uk');
  }
});

test('различает ники по источнику, ссылки по домену и прочие контакты', () => {
  for (const [source, contact, contactType] of [
    ['instagram', '@test_user', 'instagram'],
    ['instagram', '@test.user', 'instagram'],
    ['manual', '@test_user', 'telegram'],
    ['instagram', 'https://t.me/test_user', 'telegram'],
    ['manual', 'https://www.instagram.com/test_user/', 'instagram'],
    ['manual', 'Через форму', 'other'],
  ]) {
    const text = '/lead Тест Тестович, ' + contact + ',';
    const result = parseManualLead({ ...manualInput, text, source });
    assert.equal(result.ok, true);
    assert.equal(result.form, source);
    assert.equal(result.contactType, contactType);
  }
});

test('делегирует разбор вставленного письма с темой и без неё', () => {
  const subject = 'Новая заявка с сайта';
  for (const text of [sample.text, 'Тема: ' + sample.subject + '\r\n\r\n' + sample.text]) {
    const pasted = parseManualLead({ ...manualInput, text, source: 'instagram' });
    assert.deepEqual(pasted, parseLeadEmail({ subject, text, receivedAt: manualInput.receivedAt }));
    assert.equal(pasted.ok, true);
    assert.equal(pasted.form, 'popup');
  }
  const incomplete = sample.text.replace('Согласие с Privacy Policy: да', '');
  const result = parseManualLead({ ...manualInput, text: incomplete });
  assert.deepEqual(result, parseLeadEmail({ subject, text: incomplete, receivedAt: manualInput.receivedAt }));
  assert.equal(result.ok, false);
  const withSubjectOnly = 'Тема: ' + sample.subject + '\nИмя: Тест Тестович\nКонтакт: test@example.com';
  assert.deepEqual(
    parseManualLead({ ...manualInput, text: withSubjectOnly }),
    parseLeadEmail({ subject, text: withSubjectOnly, receivedAt: manualInput.receivedAt }),
  );
});

test('детерминирует leadId ручной заявки по тексту, источнику и времени', () => {
  const text = manualInput.text + '\nВторая строка';
  const { leadId } = parseManualLead({ ...manualInput, text });
  assert.equal(parseManualLead({ text: text.replaceAll('\n', '\r\n'), receivedAt: '2026-11-27T11:00:00+02:00' }).leadId, leadId);
  assert.notEqual(parseManualLead({ ...manualInput, text, source: 'instagram' }).leadId, leadId);
  assert.notEqual(parseManualLead({ ...manualInput, text: text + '!' }).leadId, leadId);
});

test('локализует источники, сохраняет значения форм сайта и порядок строк карточки', () => {
  const manual = parseManualLead({ ...manualInput, source: 'instagram' });
  assert.equal(buildCard(manual, 'new').text, [
    'Нова заявка',
    'Контакт: test@example.com',
    'Імʼя: Тест Тестович',
    'Послуга: ',
    'Джерело: Instagram',
    'Заявка: ' + manual.leadId,
    '',
    'Повідомлення:',
    manual.message,
  ].join('\n'));
  for (const [source, label] of [
    ['site', 'сайт'], ['instagram', 'Instagram'], ['manual', 'вручну'],
    ['popup', 'popup'], ['contacts', 'contacts'], ['<тест>&', '&lt;тест&gt;&amp;'], ['__proto__', '__proto__'],
  ]) {
    assert.equal(buildCard({ ...manual, source }, 'new').text.split('\n')[4], 'Джерело: ' + label);
    assert.equal(buildCard({ ...manual, form: source }, 'new').text.split('\n')[4], 'Джерело: ' + label);
  }
  const email = parseLeadEmail(sample);
  assert.deepEqual(buildCard(email, 'new'), buildCard({ ...email, form: undefined }, 'new'));
  assert.doesNotMatch(buildCard(email, 'new').text, /^Джерело:/m);
});

test('алерт содержит пять полей и экранирует HTML', () => {
  const alert = buildAlert({
    workflowName: 'Очередь <тест>', nodeName: 'Ввод & разбор', message: '<ошибка> & детали',
    executionId: 0, at: sample.receivedAt,
  });
  assert.deepEqual(alert, { text: [
    '<b>Збій сценарію</b>',
    'Сценарій: Очередь &lt;тест&gt;',
    'Вузол: Ввод &amp; разбор',
    'Помилка: &lt;ошибка&gt; &amp; детали',
    'Номер запуску: 0',
    'Час: ' + sample.receivedAt,
  ].join('\n') });
});

test('алерт подставляет «не вказано» вместо отсутствующих или пустых полей', () => {
  const alert = buildAlert({});
  assert.deepEqual(buildAlert(), alert);
  assert.deepEqual(buildAlert({ message: '  ', nodeName: null }), alert);
  assert.equal(alert.text.match(/не вказано/g).length, 5);
  assert.doesNotMatch(alert.text, /undefined/);
});

test('алерт сокращает сообщение до 500 символов с пометкой до HTML-экранирования', () => {
  const suffix = '… [текст скорочено]';
  const prefix = 'я'.repeat(500 - suffix.length - 2) + '&';
  const { text } = buildAlert({ message: prefix + '😀' + '<'.repeat(600) });
  assert.ok(text.split('\n')[3].endsWith(prefix.replace('&', '&amp;') + suffix));
  assert.ok(text.isWellFormed());
  assert.doesNotMatch(buildAlert({ message: 'я'.repeat(500) }).text, /скорочено/);
});

const reminderLead = (leadId, age, fields = {}) => ({
  leadId, name: 'Тест Тестович', form: 'manual',
  receivedAt: new Date(Date.parse(now) - age * 60_000).toISOString(),
  ...fields,
});

test('напоминает в полуоткрытом окне и учитывает настраиваемый порог и интервал', () => {
  const leads = [119, 120, 149, 150].map((age) => reminderLead(String(age), age));
  const reminder = buildReminder({ leads, claims: [], now });
  assert.deepEqual(reminder.overdue, ['120', '149']);
  assert.equal(reminder.count, 2);
  assert.match(reminder.text, /Відкритих заявок: 2 · чекають щонайменше 120 хв/);
  assert.equal(reminder.text.split('\n')[1], '• Тест Тестович · вручну');
  const custom = buildReminder({ leads, claims: [], now, remindAfterMinutes: 149, intervalMinutes: 1 });
  assert.deepEqual(custom.overdue, ['149']);
  const next = buildReminder({ leads, claims: [], now: '2026-11-27T12:30:00Z' });
  assert.deepEqual(next.overdue, ['119']);
});

test('исключает взятые, обработанные и дубли, пропускает пустые списки и плохие даты', () => {
  const leads = ['A', 'B', 'C', 'D'].map((leadId) => reminderLead(leadId, 120));
  const claims = [
    { leadId: 'A', action: 'take' }, { leadId: 'B', action: 'done' },
    { leadId: 'C', action: 'dup' }, { leadId: 'D', action: 'other' },
  ];
  assert.deepEqual(buildReminder({ leads, claims, now }).overdue, ['D']);
  const empty = { text: '', overdue: [], count: 0 };
  assert.deepEqual(buildReminder({ leads: [], claims, now }), empty);
  assert.deepEqual(buildReminder({ leads: leads.slice(0, 3), claims, now }), empty);
  assert.deepEqual(buildReminder({ leads: [{ leadId: 'A', receivedAt: 'bad' }], claims: [], now }), empty);
});

test('показывает максимум десять заявок и сохраняет все уникальные ID', () => {
  const leads = Array.from({ length: 12 }, (_, index) => reminderLead('test-' + index, 125));
  leads[0].source = 'instagram <тест> &';
  leads[0].name += '\nТест 2';
  const reminder = buildReminder({ leads: [...leads, leads[0]], claims: [], now });
  assert.equal(reminder.count, 12);
  assert.deepEqual(reminder.overdue, leads.map(({ leadId }) => leadId));
  const lines = reminder.text.split('\n');
  assert.equal(lines.length, 12);
  assert.equal(lines[1], '• Тест Тестович Тест 2 · instagram &lt;тест&gt; &amp;');
  assert.equal(lines.at(-1), 'та ще 2');
});

test('в текстах бота отсутствуют прежние русские подписи', () => {
  const lead = parseManualLead({ ...manualInput, text: '/lead Тест Тестович, @test_user, Тест' });
  const card = buildCard({ ...lead, message: 'я'.repeat(3501) }, 'new');
  const reminderLeads = Array.from({ length: 11 }, (_, index) => reminderLead('test-' + index, 125));
  reminderLeads[0].source = 'site';
  reminderLeads[1].source = 'instagram';
  reminderLeads[2].form = 'popup';
  reminderLeads[3].name = undefined;
  reminderLeads[3].form = undefined;
  const reminder = buildReminder({ leads: reminderLeads, claims: [], now });
  assert.deepEqual(reminder.text.split('\n').slice(1, 5), [
    '• Тест Тестович · сайт',
    '• Тест Тестович · Instagram',
    '• Тест Тестович · popup',
    '• не вказано · не вказано',
  ]);

  const outputs = [
    card.text,
    ...card.inlineKeyboard[0].map(({ text }) => text),
    buildCard(lead, 'taken').text,
    buildCard(lead, 'replied').text,
    buildDigest({ leads: [lead], claims: [], now }).text,
    buildDigest({ leads: [], claims: [], now }).text,
    reminder.text,
    buildAlert({ message: 'я'.repeat(501) }).text,
  ];
  const previousLabels = [
    'Новая', 'Взял заявку', 'Ответил', 'Имя:', 'Услуга:', 'Источник:', 'Сообщение:', 'текст сокращён',
    'за последние 24 часа', 'заявок не было', 'Пришло:', 'Дубли/спам:', 'До взятия', 'медиана',
    'Без взятия дольше', 'Открытых заявок', 'ждут не менее', ' мин', 'и ещё',
    'Сбой сценария', 'Сценарий:', 'Узел:', 'Ошибка:', 'Номер запуска:', 'Время:', 'не указано',
  ];
  for (const output of outputs) {
    for (const label of previousLabels) {
      assert.ok(!output.toLowerCase().includes(label.toLowerCase()), label + '\n' + output);
    }
  }
});

test('каждая новая функция работает отдельно в чистом JS-контексте', () => {
  const scenarios = [
    [parseManualLead, manualInput],
    [parseManualLead, { ...manualInput, text: 'Імʼя: Тест Тестович\nКонтакт: @test_user' }],
    [parseManualLead, { ...manualInput, text: sample.text }],
    [buildAlert, { message: '<ошибка>' }],
    [buildReminder, { leads: [reminderLead('test-1', 120)], claims: [], now }],
  ];
  for (const [fn, input] of scenarios) {
    const output = runInNewContext('(' + fn.toString() + ')(input)', { input });
    assert.equal(JSON.stringify(output), JSON.stringify(fn(input)), fn.name);
  }
});

test('/lead: контакт можно написать первым, имя берётся из ника', () => {
  const input = { source: 'instagram', receivedAt: '2026-11-28T08:00:00.000Z' };
  const nick = parseManualLead({ ...input, text: '/lead @anna_test, потрібен чат-бот' });
  assert.equal(nick.ok, true);
  assert.equal(nick.name, 'anna_test');
  assert.equal(nick.contact, '@anna_test');
  assert.equal(nick.contactType, 'instagram');
  assert.equal(nick.message, 'потрібен чат-бот');

  const only = parseManualLead({ ...input, text: '/lead @anna_test' });
  assert.equal(only.ok, true);
  assert.equal(only.message, '');

  const mail = parseManualLead({ ...input, text: '/lead test@example.com, Потрібен бот, терміново' });
  assert.equal(mail.contactType, 'email');
  assert.equal(mail.message, 'Потрібен бот, терміново');

  const regular = parseManualLead({ ...input, text: '/lead Анна, @anna_test, хочу бот' });
  assert.equal(regular.name, 'Анна');
  assert.equal(regular.message, 'хочу бот');

  assert.equal(parseManualLead({ ...input, text: '/lead Тест' }).ok, false);
});
