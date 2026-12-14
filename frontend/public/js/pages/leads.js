import { api } from '../api.js';
import { richText, crewField, bindCrewFilter, esc, fmt, num, dateRu, dateTimeRu, srcClass, toast, openDrawer, closeDrawer, formModal, confirmModal, opt, emptyState, today } from '../ui.js';
import { docsBlock, uploadDoc } from './docs.js';

let S, D;

export async function render(main, r, state) {
  S = state; D = state.dicts;
  const all = await api.get('/api/leads');
  const open = all.filter(l => !['won', 'lost'].includes(l.stage));
  const won = all.filter(l => l.stage === 'won'), lost = all.filter(l => l.stage === 'lost');
  const stages = D.lead_stages.filter(s => !['won', 'lost'].includes(s));
  const cols = stages.map(st => {
    const ls = open.filter(l => l.stage === st);
    return `<div class="col"><h3>${esc(D.lead_stage_names[st])}<span>${ls.length}</span></h3>
      ${ls.map(card).join('') || '<div class="small mute" style="padding:8px 4px">Пусто</div>'}</div>`;
  }).join('');
  main.innerHTML = `<div class="head"><div><h1>Заявки</h1><p>${open.length} в работе · ${won.length} договоров · ${lost.length} проиграно</p></div>
    <div class="row"><button class="btn" data-closed>Закрытые · ${won.length + lost.length}</button><button class="btn p" data-new>Новая заявка</button></div></div>
    ${all.length ? `<div class="kan">${cols}</div>` : emptyState('Заявок пока нет', 'Нажмите «Новая заявка». Источник обязателен — на нём держится вся аналитика по каналам.')}`;
  main.querySelector('[data-new]').onclick = newLead;
  main.querySelector('[data-closed]').onclick = () => showClosed([...won, ...lost]);
  main.querySelectorAll('.lead').forEach(el => el.onclick = () => openLead(Number(el.dataset.id)));
  if (r.id) openLead(Number(r.id));
}

function card(l) {
  return `<div class="lead" data-id="${l.id}"><b>${esc(l.name)}</b>
    <div class="m">${l.area_m2 ? num(l.area_m2) + ' м² · ' : ''}${esc(D.project_kinds[l.project_kind] || '')}${l.offer_sum ? ' · КП ' + fmt(l.offer_sum) : ''}</div>
    <div class="f"><span class="src ${srcClass(l.source)}">${esc(D.sources[l.source] || l.source)}</span><span class="small mute">${dateRu(l.updated_at)}</span></div></div>`;
}

function srcOptions() { return opt(D.sources); }

function newLead() {
  formModal({
    title: 'Новая заявка', submit: 'Создать',
    fields: [
      { name: 'name', label: 'Имя и объект', placeholder: 'Марина, ЖК Прокшино', required: true },
      { name: 'phone', label: 'Телефон', type: 'tel', inputmode: 'tel' },
      { name: 'source', label: 'Откуда узнали (обязательно)', type: 'select', options: srcOptions(), value: 'profi' },
      { name: 'lead_cost', label: 'Стоимость лида, ₽ (для профи.ру — по факту)', type: 'number', value: 0, min: 0 },
      { name: 'area_m2', label: 'Площадь, м²', type: 'number', step: '0.1', inputmode: 'decimal' },
      { name: 'project_kind', label: 'Проект', type: 'select', options: opt(D.project_kinds), value: 'none' },
      { name: 'address', label: 'Адрес' },
      { name: 'note', label: 'Заметка', type: 'textarea' },
    ],
    onSubmit: async (v) => { v.lead_cost = v.lead_cost || 0; const l = await api.post('/api/leads', v); toast('Заявка создана'); location.hash = '#/leads/' + l.id; },
  });
}

async function openLead(id) {
  let l;
  try { l = await api.get('/api/leads/' + id); } catch (e) { return toast(e.message, true); }
  const idx = D.lead_stages.indexOf(l.stage);
  const open = !['won', 'lost'].includes(l.stage);
  const next = open && l.stage !== 'offer_sent' ? D.lead_stages[idx + 1] : null;
  const d = openDrawer(`
    <h2>${esc(l.name)}</h2>
    <div class="row" style="margin-top:6px"><span class="src ${srcClass(l.source)}">${esc(D.sources[l.source])}</span><span class="small mute">лид ${fmt(l.lead_cost)}</span>${l.phone ? `<a class="small" href="tel:${esc(l.phone)}">${esc(l.phone)}</a>` : ''}</div>
    <div class="stages">${D.lead_stages.filter(s => s !== 'lost').map((s, i) => `<span class="${l.stage !== 'lost' && i <= idx ? 'on' : ''}"></span>`).join('')}</div>
    <div class="small ${l.stage === 'lost' ? 'warn' : 'mute'}">Этап: ${esc(D.lead_stage_names[l.stage])}${l.lost_reason ? ' — ' + esc(l.lost_reason) : ''}${l.object_id ? ` · <a href="#/objects/${l.object_id}">открыть объект</a>` : ''}</div>
    <dl class="dl">
      <dt>Площадь</dt><dd>${l.area_m2 ? num(l.area_m2) + ' м²' : '—'}</dd>
      <dt>Проект</dt><dd>${esc(D.project_kinds[l.project_kind] || '—')}</dd>
      <dt>Адрес</dt><dd>${esc(l.address || '—')}</dd>
      <dt>КП</dt><dd>${l.offer_sum ? fmt(l.offer_sum) + (l.tariff ? ' · ' + esc(l.tariff) : '') : '—'}</dd>
      <dt>Заметка</dt><dd>${l.note ? richText(l.note) : '—'}</dd>
      ${l.utm ? `<dt>Метки</dt><dd class="small mute" style="word-break:break-all">${esc(l.utm)}</dd>` : ''}
    </dl>
    <div class="row">
      ${next ? `<button class="btn p" data-next>${esc(D.lead_stage_names[next])} →</button>` : ''}
      ${open && l.stage === 'offer_sent' ? `<button class="btn p" data-convert>Договор подписан → создать объект</button>` : ''}
      ${open ? `<button class="btn" data-lost>Проиграна</button>` : ''}
      <button class="btn" data-edit>Изменить</button>
    </div>
    <div class="lead-calc" id="lead-calc"><div class="row sp"><h3 style="margin:0">Расчёты</h3><a class="btn s p" href="#/calc/new?lead=${l.id}">+ новый расчёт</a></div><div data-list class="small mute" style="margin-top:6px">…</div></div>
    <div id="lead-docs"></div>
    <div class="row sp" style="margin-top:20px"><h3>История</h3><button class="btn s" data-act>+ запись</button></div>
    <ul class="timeline">${l.activities.map(a => `<li>${richText(a.text)}<small>${dateTimeRu(a.created_at)}${a.user_name ? ' · ' + esc(a.user_name) : ''}</small></li>`).join('') || '<li class="mute">Пусто</li>'}</ul>
  `);
  api.get('/api/estimates?lead_id=' + l.id).then(list => {
    const box = d.querySelector('#lead-calc [data-list]'); if (!box) return;
    box.className = '';
    box.innerHTML = list.length ? list.map(e => `<a class="ec" href="#/calc/${e.id}"><span><b>${esc(e.title || 'Расчёт')}</b><br><span class="small mute">${dateRu(e.updated_at)}${e.share_token ? ' · КП отправлено' : ''}</span></span><span class="num small">Баз. ${fmt(e.summary.basic?.price)}<br>Ст. <b>${fmt(e.summary.std?.price)}</b><br>Под кл. ${fmt(e.summary.turnkey?.price)}</span></a>`).join('')
      : '<div class="small mute">Пока нет. На замере нажмите «+ новый расчёт» — объект и площадь подставятся из заявки.</div>';
  }).catch(() => {});
  docsBlock(d.querySelector('#lead-docs'), l.documents, { lead_id: l.id }, () => openLead(id), open ? 'Прикрепите КП на этапе «Смета отправлена», договор — при подписании.' : '');
  d.querySelector('[data-next]')?.addEventListener('click', async () => {
    if (next === 'offer_sent') {
      const kp = (await api.get(`/api/leads/${id}/autofill`).catch(() => ({}))).offer;
      const fields = [{ name: 'offer_sum', label: 'Сумма КП, ₽', type: 'number', required: true, value: kp ? kp.offer_sum : (l.offer_sum || '') },
        { name: 'tariff', label: 'Тариф', type: 'select', options: opt(Object.fromEntries(D.tariffs.map(t => [t, t]))), value: kp ? kp.tariff : (l.tariff || 'Стандарт') },
        { name: 'area_m2', label: 'Площадь, м²', type: 'number', step: '0.1', value: (kp && kp.area_m2) || l.area_m2 || '' }];
      if (kp) fields.push({ name: 'attach', label: 'КП в документы заявки', type: 'select', value: 'yes', options: [{ value: 'yes', label: `Приложить PDF из расчёта «${kp.title || 'Расчёт'}»` }, { value: 'no', label: 'Не прикладывать' }] });
      fields.push({ name: 'file', label: kp ? 'Или свой файл КП' : 'Файл КП (можно позже)', type: 'file' });
      return formModal({ title: 'Смета отправлена', submit: 'Отметить', fields,
        intro: kp ? `Заполнено из расчёта «${esc(kp.title || 'Расчёт')}»${kp.shared ? ' (по нему отправлена ссылка на КП)' : ''}: тариф и сумма КП как у клиента.` : 'Расчётов по заявке нет — заполните вручную.',
        onSubmit: async (v) => {
          await api.patch('/api/leads/' + id, { offer_sum: v.offer_sum, tariff: v.tariff, ...(v.area_m2 ? { area_m2: v.area_m2 } : {}) });
          if (v.file) await uploadDoc(v.file, { lead_id: id, kind: 'offer', title: 'КП «' + v.tariff + '»' });
          else if (kp && v.attach === 'yes') await api.post(`/api/estimates/${kp.estimate_id}/kp-doc`, {});
          await api.post(`/api/leads/${id}/stage`, { stage: 'offer_sent', comment: fmt(v.offer_sum) + ' · ' + v.tariff });
          toast('Отмечено'); refresh(id);
        } });
    }
    await api.post(`/api/leads/${id}/stage`, { stage: next }); toast(D.lead_stage_names[next]); refresh(id);
  });
  d.querySelector('[data-lost]')?.addEventListener('click', () => formModal({ title: 'Причина отказа', submit: 'Закрыть заявку',
    fields: [{ name: 'lost_reason', label: 'Почему проиграли', type: 'select', options: D.lost_reasons.map(x => ({ value: x, label: x })) }, { name: 'comment', label: 'Комментарий' }],
    onSubmit: async (v) => { await api.post(`/api/leads/${id}/stage`, { stage: 'lost', ...v }); toast('Заявка закрыта'); closeDrawer(); location.hash = '#/leads'; render(document.getElementById('main'), {}, S); } }));
  d.querySelector('[data-act]').onclick = () => formModal({ title: 'Запись в историю', submit: 'Добавить',
    fields: [{ name: 'kind', label: 'Тип', type: 'select', options: [{ value: 'call', label: 'Звонок' }, { value: 'message', label: 'Сообщение' }, { value: 'measure', label: 'Замер' }, { value: 'note', label: 'Заметка' }] }, { name: 'text', label: 'Что произошло', required: true }],
    onSubmit: async (v) => { await api.post(`/api/leads/${id}/activities`, v); refresh(id); } });
  d.querySelector('[data-edit]').onclick = () => formModal({ title: 'Изменить заявку',
    fields: [
      { name: 'name', label: 'Имя и объект', value: l.name, required: true }, { name: 'phone', label: 'Телефон', value: l.phone || '' },
      { name: 'source', label: 'Источник', type: 'select', options: srcOptions(), value: l.source },
      { name: 'lead_cost', label: 'Стоимость лида, ₽', type: 'number', value: l.lead_cost },
      { name: 'area_m2', label: 'Площадь, м²', type: 'number', step: '0.1', value: l.area_m2 || '' },
      { name: 'project_kind', label: 'Проект', type: 'select', options: opt(D.project_kinds), value: l.project_kind },
      { name: 'address', label: 'Адрес', value: l.address || '' }, { name: 'note', label: 'Заметка', type: 'textarea', value: l.note || '' },
    ],
    onSubmit: async (v) => { await api.patch('/api/leads/' + id, v); toast('Сохранено'); refresh(id); } });
  d.querySelector('[data-convert]')?.addEventListener('click', async () => {
    const [foremen, crews, af] = await Promise.all([api.get('/api/foremen'), api.get('/api/crews'), api.get(`/api/leads/${id}/autofill`).catch(() => ({}))]);
    const c = af.contract || null, saved = c && c.saved;
    const pick = (a, b) => (a !== null && a !== undefined && a !== '') ? a : b;
    const intro = !c ? 'Заявка станет объектом, документы переедут в него. Расчётов нет — суммы впишите из Приложения 1.'
      : saved ? `Заполнено из договора по расчёту «${esc(c.title || 'Расчёт')}»: заказчик, адрес, номер, сроки и суммы Приложения 1.${c.package ? '' : ' Пакет договора сохранится в документы объекта.'}`
      : `Договор по расчёту «${esc(c.title || 'Расчёт')}» ещё не заполнен — суммы и тариф взяты из КП, номер и заказчика проверьте.`;
    const m = formModal({ title: 'Договор подписан', submit: 'Создать объект', intro,
      fields: [
        { name: 'client_name', label: 'Заказчик', value: pick(c && c.client_name, l.name) },
        { name: 'phone', label: 'Телефон', type: 'tel', value: pick(c && c.phone, l.phone || '') },
        { name: 'address', label: 'Адрес объекта', value: pick(c && c.address, l.address || '') },
        { name: 'area_m2', label: 'Площадь, м²', type: 'number', step: '0.1', value: pick(c && c.area_m2, l.area_m2 || '') },
        { name: 'works_sum', label: 'Работы по смете, ₽', type: 'number', required: true, value: c ? c.works_sum : '' },
        { name: 'materials_client_sum', label: 'Материалы для клиента по смете, ₽', type: 'number', value: c ? c.materials_client_sum : 0 },
        { name: 'tariff', label: 'Тариф', type: 'select', options: opt(Object.fromEntries(D.tariffs.map(t => [t, t]))), value: pick(c && c.tariff, l.tariff || 'Стандарт') },
        { name: 'foreman_id', label: 'Прораб', type: 'select', options: [{ value: '', label: '— назначить позже —' }, ...foremen.map(f => ({ value: f.id, label: f.name }))] },
        crewField(crews),
        { name: 'start_date', label: 'Дата старта', type: 'date', value: (saved && c.date) || today() },
        { name: 'end_date', label: 'Срок окончания работ', type: 'date', value: (saved && c.end) || '' },
        { name: 'contract_number', label: 'Номер договора', value: (saved && c.number) || '' },
        { name: 'file', label: saved ? 'Свой файл договора (если не из CRM)' : 'Файл договора (можно позже)', type: 'file' },
      ],
      onSubmit: async (v) => {
        if (v.file) await uploadDoc(v.file, { lead_id: id, kind: 'contract', title: 'Договор' + (v.contract_number ? ' № ' + v.contract_number : '') });
        v.foreman_id = v.foreman_id ? Number(v.foreman_id) : null; v.crew_id = v.crew_id ? Number(v.crew_id) : null;
        if (saved && !v.file) v.estimate_id = c.estimate_id;
        delete v.file;
        const o = await api.post(`/api/leads/${id}/convert`, v);
        toast('Объект создан'); closeDrawer(); location.hash = '#/objects/' + o.id;
      } });
    bindCrewFilter(m, crews);
  });
}

async function refresh(id) { await render(document.getElementById('main'), {}, S); openLead(id); }

function showClosed(list) {
  openDrawer(`<h2>Закрытые заявки</h2><table style="margin-top:12px"><tr><th>Кто</th><th>Канал</th><th>Итог</th></tr>
    ${list.map(l => `<tr class="click" data-id="${l.id}"><td>${esc(l.name)}<div class="small mute">${dateRu(l.updated_at)}</div></td><td><span class="src ${srcClass(l.source)}">${esc(D.sources[l.source])}</span></td><td>${l.stage === 'won' ? `<span class="tag ok">договор</span>` : `<span class="tag warn">${esc(l.lost_reason || 'проиграна')}</span>`}</td></tr>`).join('') || '<tr><td colspan="3" class="mute">Пусто</td></tr>'}</table>`)
    .querySelectorAll('tr.click').forEach(tr => tr.onclick = () => openLead(Number(tr.dataset.id)));
}
