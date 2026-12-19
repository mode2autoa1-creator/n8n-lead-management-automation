'use strict';

function parseManualLead(input) {
  // Share the standalone email parser between the module and the manual Code node.
  if (input === undefined) return parseLeadEmail;

  const { text, source = 'manual', receivedAt } = input;
  const body = typeof text === 'string' ? text.replace(/\r\n?/g, '\n') : '';
  const commandText = body.trimStart();
  const command = /^\/lead(?:@[a-z0-9_]+)?(?:\s+|$)/i.exec(commandText);
  const fields = { name: '', contact: '', service: '', message: '', form: source === 'instagram' ? source : 'manual' };

  if (command) {
    const [rawFirst = '', rawSecond = '', ...rest] = commandText.slice(command[0].length).split(',');
    const first = rawFirst.trim();
    const second = rawSecond.trim();
    const looksLikeContact = (value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
      || /^\+?[\d\s().-]{7,}$/.test(value)
      || /^@[A-Za-z0-9_.]{3,}$/.test(value)
      || /^(?:https?:\/\/)?(?:t\.me|instagram\.com)\//i.test(value);
    if (looksLikeContact(first) && !looksLikeContact(second)) {
      // Contact written first: «@nick, суть заявки». The name falls back to the nick.
      fields.name = first.replace(/^@/, '') || first;
      fields.contact = first;
      fields.message = [rawSecond, ...rest].join(',').trim();
    } else {
      fields.name = first;
      fields.contact = second;
      fields.message = rest.join(',').trim();
    }
  } else {
    const emailSubject = /^(?:Тема:[ \t]*)?Новая заявка с сайта(?=[ \t\n:]|$)/.test(commandText);
    const hasForm = /^[ \t]*Форма[ \t]*:/m.test(body);
    const hasEmailMetadata = /^[ \t]*(?:Страница|Согласие с Privacy Policy)[ \t]*:/m.test(body);
    if (emailSubject || (hasForm && hasEmailMetadata)) {
      return parseLeadEmail({ subject: 'Новая заявка с сайта', text: body, receivedAt });
    }

    const labels = new Map([
      ['имя', 'name'],
      ['імʼя', 'name'],
      ["ім'я", 'name'],
      ['контакт', 'contact'],
      ['услуга', 'service'],
      ['послуга', 'service'],
      ['сообщение', 'message'],
      ['повідомлення', 'message'],
    ]);
    let readingMessage = false;
    const messageLines = [];
    for (const line of body.split('\n')) {
      const match = /^[ \t]*([^:\t ]+)[ \t]*:[ \t]*(.*)$/.exec(line);
      const key = labels.get(match?.[1].toLowerCase());
      if (key) {
        readingMessage = key === 'message';
        if (readingMessage) messageLines.push(match[2]);
        else fields[key] = match[2].trim();
      } else if (readingMessage) {
        messageLines.push(line);
      }
    }
    fields.message = messageLines.join('\n').trim();
  }

  return parseLeadEmail({ subject: fields.form, text: body, receivedAt }, fields);

  function parseLeadEmail({ subject, text, receivedAt }, manual = null) {
    const title = typeof subject === 'string' ? subject.trim() : '';
    const body = typeof text === 'string' ? text.replace(/\r\n?/g, '\n') : '';
    const received = new Date(receivedAt ?? NaN);
    const timestamp = Number.isFinite(received.getTime()) ? received.toISOString() : null;
    const errors = [];
    const labels = new Map([
      ['Имя', ['name', 'Імʼя']],
      ['Контакт', ['contact', 'Контакт']],
      ['Услуга', ['service', 'Послуга']],
      ['Форма', ['form', 'Форма']],
      ['Страница', ['pageUrl', 'Сторінка']],
      ['Согласие с Privacy Policy', ['consent', 'Згода з політикою конфіденційності']],
    ]);
    const fields = new Map();
    const messageLines = [];
    let hasMessage = false;
    let readingMessage = false;

    if (!manual && !title.startsWith('Новая заявка с сайта')) {
      errors.push('Тема має починатися з «Новая заявка с сайта».');
    }
    if (!timestamp) errors.push(manual ? 'Некоректний час отримання заявки.' : 'Некоректний час отримання листа.');

    if (manual) {
      for (const [key, value] of Object.entries(manual)) fields.set(key, value);
      if (!manual.name) errors.push('Немає значення поля «Імʼя».');
      if (!manual.contact) errors.push('Немає значення поля «Контакт».');
    } else {
      for (const line of body.split('\n')) {
        const labelMatch = /^[ \t]*([^:]+?)[ \t]*:[ \t]*(.*)$/.exec(line);
        const label = labelMatch?.[1];
        if (readingMessage && label !== 'Форма') {
          messageLines.push(line);
          continue;
        }
        if (label === 'Сообщение') {
          if (hasMessage) errors.push('Поле «Повідомлення» вказано двічі.');
          hasMessage = true;
          readingMessage = true;
          if (labelMatch[2]) messageLines.push(labelMatch[2]);
        } else if (labels.has(label)) {
          if (label === 'Форма') readingMessage = false;
          const [key, displayLabel] = labels.get(label);
          if (fields.has(key)) errors.push('Поле «' + displayLabel + '» вказано двічі.');
          fields.set(key, labelMatch[2].trim());
        }
      }

      if (!hasMessage) errors.push('Немає поля «Повідомлення».');
      if (readingMessage) errors.push('Після повідомлення очікується поле «Форма».');
      for (const [key, displayLabel] of labels.values()) {
        if (!fields.get(key)) errors.push('Немає значення поля «' + displayLabel + '».');
      }
    }

    const name = fields.get('name') ?? '';
    const contact = fields.get('contact') ?? '';
    const service = fields.get('service') ?? '';
    const form = fields.get('form') ?? '';
    const pageUrl = fields.get('pageUrl') ?? '';
    const consentValue = fields.get('consent')?.toLowerCase();
    const consent = consentValue === 'да';
    if (consentValue && consentValue !== 'да' && consentValue !== 'нет') {
      errors.push('Згода має містити значення «да» або «нет».');
    }
    const page = /^https?:\/\/[^/\s?#]+(\/[^?#\s]*)?(?:[?#]\S*)?$/i.exec(pageUrl);
    if (pageUrl && !page) errors.push('Некоректна адреса сторінки.');
    const siteLanguage = /^\/ua(?:\/|$)/.test(page?.[1] ?? '') ? 'uk' : 'ru';
    const lang = manual ? (/[іїєґ]/i.test(body) ? 'uk' : 'ru') : siteLanguage;
    const message = manual?.message ?? messageLines.join('\n').replace(/^(?:[ \t]*\n)+|(?:\n[ \t]*)+$/g, '');
    let contactType = 'other';
    if (manual && /^(?:https?:\/\/)?(?:www\.)?instagram\.com\/\S+$/i.test(contact)) {
      contactType = 'instagram';
    } else if (manual?.form === 'instagram' && /^@[a-z0-9_.]+$/i.test(contact)) {
      contactType = 'instagram';
    } else if (manual && /^(?:https?:\/\/)?(?:www\.)?t\.me\/\S+$/i.test(contact)) {
      contactType = 'telegram';
    } else if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact)) {
      contactType = 'email';
    } else if (/^(?:@|(?:https?:\/\/)?t\.me\/)[a-z0-9_]+\/?$/i.test(contact)) {
      contactType = 'telegram';
    } else if (/^\+?[\d(][\d \t().-]*$/.test(contact) && /^\d{7,15}$/.test(contact.replace(/\D/g, ''))) {
      contactType = 'phone';
    }

    let leadId = null;
    if (errors.length === 0) {
      // 64-bit FNV-1a over the UTF-16 code units, using only built-in JavaScript.
      const input = JSON.stringify([title, body, timestamp]);
      let hash = 0xcbf29ce484222325n;
      for (let i = 0; i < input.length; i += 1) {
        hash = BigInt.asUintN(64, (hash ^ BigInt(input.charCodeAt(i))) * 0x100000001b3n);
      }
      leadId = timestamp.split('T')[0].replace(/[+-]/g, '') + '-' + hash.toString(36);
    }

    return {
      ok: errors.length === 0, leadId, receivedAt: timestamp, name, contact, contactType,
      service, message, form, pageUrl, lang, consent, errors,
    };
  }
}

const parseLeadEmail = parseManualLead();

function buildCard(lead, state) {
  const status = typeof state === 'string' ? state : state.status;
  let statusLine;
  let actions = [];
  switch (status) {
    case 'new':
      statusLine = 'Нова заявка';
      actions = [['Беру', 'take'], ['Дубль/спам', 'dup'], ['Відповів', 'done']];
      break;
    case 'taken':
      statusLine = ['Взяв заявку', state.takenBy, state.takenAt].filter(Boolean).join(' · ');
      actions = [['Відповів', 'done']];
      break;
    case 'duplicate':
      statusLine = 'Дубль/спам';
      break;
    case 'replied':
      statusLine = 'Відповів';
      break;
    default:
      throw new RangeError('Невідомий статус заявки.');
  }
  if (typeof lead.leadId !== 'string' || !/^[A-Za-z0-9-]{1,24}$/.test(lead.leadId)) {
    throw new TypeError('Некоректний ідентифікатор заявки.');
  }

  const inlineKeyboard = actions.length ? [actions.map(([text, action]) => ({
    text,
    callback_data: action + ':' + lead.leadId,
  }))] : [];
  const source = lead.source || (lead.pageUrl ? '' : lead.form);
  const sourceLabels = new Map([['site', 'сайт'], ['instagram', 'Instagram'], ['manual', 'вручну']]);
  const lines = [
    statusLine,
    'Контакт: ' + lead.contact,
    'Імʼя: ' + lead.name,
    'Послуга: ' + lead.service,
    ...(source ? ['Джерело: ' + (sourceLabels.get(source) ?? source)] : []),
    'Заявка: ' + lead.leadId,
    '',
    'Повідомлення:',
    lead.message,
  ];
  let plainText = lines.join('\n');
  const limit = 3500;
  if (plainText.length > limit) {
    const suffix = '\n… [текст скорочено]';
    plainText = plainText.slice(0, limit - suffix.length).replace(/[\uD800-\uDBFF]$/, '') + suffix;
  }
  const text = plainText.replace(/[&<>]/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
  })[character]);
  return { text, inlineKeyboard };
}

function parseCallback(data) {
  if (typeof data !== 'string') return null;
  const match = /^(take|dup|done):([A-Za-z0-9-]{1,24})$/.exec(data);
  return match ? { action: match[1], leadId: match[2] } : null;
}

function resolveClaim(claimRows, leadId) {
  let winner = null;
  let attempts = 0;
  for (const row of claimRows) {
    if (row.leadId !== leadId || row.action !== 'take') continue;
    const rowIndex = Number(row.rowIndex);
    if (!Number.isSafeInteger(rowIndex) || rowIndex < 1) continue;
    attempts += 1;
    if (winner === null || rowIndex < winner.rowIndex) {
      const { userId, userName, clickAt } = row;
      winner = { userId, userName, clickAt, rowIndex };
    }
  }
  return {
    winner,
    attempts,
    isFirst: (userId) => winner?.userId != null && userId != null && String(winner.userId) === String(userId),
  };
}

function buildDigest({ leads, claims, now, slaMinutes = 60 }) {
  const nowMs = new Date(now ?? NaN).getTime();
  if (!Number.isFinite(nowMs)) throw new TypeError('Некоректний час дайджесту.');
  if (!Number.isFinite(slaMinutes) || slaMinutes < 0) throw new RangeError('Некоректний SLA.');
  const minute = 60_000;
  const cutoff = nowMs - 24 * 60 * minute;
  const history = new Map();
  for (const { leadId, action, rowIndex, clickAt } of claims) {
    const index = Number(rowIndex);
    if (!Number.isSafeInteger(index) || index < 1) continue;
    if (!history.has(leadId)) history.set(leadId, {});
    const event = history.get(leadId);
    switch (action) {
      case 'take':
        if (!event.take || index < event.take.rowIndex) event.take = { rowIndex: index, clickAt };
        break;
      case 'dup':
        event.duplicate = true;
        break;
      case 'done':
        event.replied = true;
        break;
    }
  }

  const overdueLeadIds = [];
  const durations = [];
  const stats = { received: 0, taken: 0, replied: 0, duplicates: 0, medianMinutes: null, maxMinutes: null, overdueLeadIds };
  for (const { leadId, receivedAt } of leads) {
    const receivedMs = new Date(receivedAt ?? NaN).getTime();
    if (!Number.isFinite(receivedMs) || receivedMs > nowMs) continue;
    const { take, duplicate, replied } = history.get(leadId) ?? {};
    if (!take && !duplicate && !replied && nowMs - receivedMs > slaMinutes * minute) {
      overdueLeadIds.push(leadId);
    }
    if (receivedMs < cutoff) continue;
    stats.received += 1;
    if (duplicate) stats.duplicates += 1;
    if (replied) stats.replied += 1;
    if (take) {
      stats.taken += 1;
      const clickMs = new Date(take.clickAt ?? NaN).getTime();
      if (clickMs >= receivedMs && clickMs <= nowMs) durations.push((clickMs - receivedMs) / minute);
    }
  }

  if (durations.length) {
    durations.sort((a, b) => a - b);
    const middle = Math.floor(durations.length / 2);
    stats.medianMinutes = durations.length % 2 ? durations[middle] : (durations[middle - 1] + durations[middle]) / 2;
    stats.maxMinutes = durations[durations.length - 1];
  }

  const lines = stats.received === 0 ? ['За останні 24 години заявок не було.'] : [
    'Заявки за останні 24 години',
    'Прийшло: ' + stats.received + ' · Взято: ' + stats.taken + ' · Відповів: ' + stats.replied,
    'Дублі/спам: ' + stats.duplicates,
    'До взяття, медіана / максимум (хв): ' + (stats.medianMinutes ?? '—') + ' / ' + (stats.maxMinutes ?? '—'),
  ];
  if (overdueLeadIds.length) lines.push('Без взяття довше ' + slaMinutes + ' хв: ' + overdueLeadIds.join(', '));
  return { text: lines.join('\n'), stats };
}

function buildAlert({ workflowName, nodeName, message, executionId, at } = {}) {
  const valueOrFallback = (value) => String(value ?? '').trim() || 'не вказано';
  const escapeHtml = (value) => value.replace(/[&<>]/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;',
  })[character]);
  const limit = 500;
  const suffix = '… [текст скорочено]';
  let errorMessage = valueOrFallback(message);
  if (errorMessage.length > limit) {
    errorMessage = errorMessage.slice(0, limit - suffix.length).replace(/[\uD800-\uDBFF]$/, '') + suffix;
  }

  return {
    text: [
      '<b>Збій сценарію</b>',
      'Сценарій: ' + escapeHtml(valueOrFallback(workflowName)),
      'Вузол: ' + escapeHtml(valueOrFallback(nodeName)),
      'Помилка: ' + escapeHtml(errorMessage),
      'Номер запуску: ' + escapeHtml(valueOrFallback(executionId)),
      'Час: ' + escapeHtml(valueOrFallback(at)),
    ].join('\n'),
  };
}

function buildReminder({ leads, claims, now, remindAfterMinutes = 120, intervalMinutes = 30 }) {
  const nowMs = new Date(now ?? NaN).getTime();
  if (!Number.isFinite(nowMs)) throw new TypeError('Некоректний час нагадування.');
  if (!Number.isFinite(remindAfterMinutes) || remindAfterMinutes < 0) {
    throw new RangeError('Некоректний поріг нагадування.');
  }
  if (!Number.isFinite(intervalMinutes) || intervalMinutes <= 0) {
    throw new RangeError('Некоректний інтервал нагадування.');
  }

  const closed = new Set();
  for (const { leadId, action } of claims) {
    if (action === 'take' || action === 'done' || action === 'dup') closed.add(leadId);
  }

  const endMinutes = remindAfterMinutes + intervalMinutes;
  const limit = 10;
  const sourceLabels = new Map([['site', 'сайт'], ['instagram', 'Instagram'], ['manual', 'вручну']]);
  const overdue = [];
  const details = [];
  for (const { leadId, receivedAt, name, source, form } of leads) {
    if (closed.has(leadId)) continue;
    const ageMinutes = (nowMs - new Date(receivedAt ?? NaN).getTime()) / 60_000;
    if (!(ageMinutes >= remindAfterMinutes && ageMinutes < endMinutes)) continue;
    overdue.push(leadId);
    closed.add(leadId);
    if (details.length < limit) {
      const sourceValue = source || form || 'не вказано';
      details.push('• ' + (name || 'не вказано') + ' · ' + (sourceLabels.get(sourceValue) ?? sourceValue));
    }
  }

  const count = overdue.length;
  if (count === 0) return { text: '', overdue, count };
  const lines = [
    'Відкритих заявок: ' + count + ' · чекають щонайменше ' + remindAfterMinutes + ' хв',
    ...details.map((line) => line.replace(/[\r\n]+/g, ' ')),
  ];
  if (count > limit) lines.push('та ще ' + (count - limit));
  const text = lines.join('\n').replace(/[&<>]/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;',
  })[character]);
  return { text, overdue, count };
}

module.exports = {
  parseLeadEmail, parseManualLead, buildCard, parseCallback, resolveClaim, buildDigest, buildAlert, buildReminder,
};
