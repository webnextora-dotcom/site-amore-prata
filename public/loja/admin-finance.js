import {api,button,byId,element,money,soldItems} from './shared.js?v=fotos-originais';

const form = byId('financeFilters');
const results = byId('financeResults');
const status = byId('financeStatus');
const timeZone = 'America/Sao_Paulo';
const dateParts = new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'});
const dates = form.elements;
// Por padrão o histórico mostra todas as vendas da loja, desde a primeira.
const HISTORY_START = '2024-01-01';
function showAllHistory() {
  form.elements.grouping.value = 'month';
  dates.start.value = HISTORY_START;
  dates.end.value = dateParts.format(new Date());
}
showAllHistory();
let query;
let request = 0;

function fiscalControls(order) {
  const section = element('details');
  const upload = element('form');
  const label = element('label','DANFE emitido pelo sistema fiscal (PDF até 3 MB)');
  const file = element('input');
  file.type = 'file';
  file.accept = 'application/pdf,.pdf';
  file.required = true;
  label.append(file);
  const save = element('button','Salvar PDF','btn-secondary btn-small');
  const message = element('p',undefined,'hint');
  message.setAttribute('role','status');
  upload.append(label,save,message);
  const print = element('a','Abrir PDF para imprimir ↗','btn-ghost');
  print.href = '/api/danfe?'+new URLSearchParams({id:order.id});
  print.target = '_blank';
  print.rel = 'noopener';
  print.hidden = !order.has_danfe;
  upload.addEventListener('submit',async event => {
    event.preventDefault();
    save.disabled = true;
    message.textContent = '';
    try {
      const pdf = file.files[0];
      if (!pdf || pdf.size > 3_000_000) throw new Error('Selecione um PDF de até 3 MB.');
      const data = await new Promise((resolve,reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result.split(',')[1]);
        reader.onerror = () => reject(new Error('Não foi possível ler o PDF.'));
        reader.readAsDataURL(pdf);
      });
      await api('danfe',{id:order.id,pdf:data});
      upload.reset();
      print.hidden = false;
      section.firstElementChild.textContent = 'DANFE';
      message.textContent = 'DANFE salvo.';
    } catch (error) {
      message.textContent = error.message;
    } finally {
      save.disabled = false;
    }
  });
  section.append(element('summary',order.has_danfe?'DANFE':'Anexar DANFE'),print,upload);
  return section;
}

const shortDate = value => value.split('-').reverse().join('/');
function periodLabel(value,grouping) {
  if (grouping === 'year') return value.slice(0,4);
  if (grouping === 'month') return value.slice(5,7)+'/'+value.slice(0,4);
  return (grouping === 'week'?'Semana de ':'')+shortDate(value);
}

function revenueAmount(cents) {
  return element('strong',money(cents),cents > 0 ? 'finance-income' : undefined);
}

function metric(label,value,sub) {
  const card = element('div',undefined,'card');
  card.append(element('p',label,'metric-label'),element('p',value,'metric-value'));
  if (sub) card.append(element('p',sub,'metric-sub'));
  return card;
}

function render(data,offset) {
  const summary = element('div',undefined,'grid-4');
  const average = data.count ? Math.round(data.total/data.count) : 0;
  summary.append(
    metric('Receita bruta',money(data.total),shortDate(query.get('start'))+' a '+shortDate(query.get('end'))),
    metric('Vendas confirmadas',String(data.count),'Ticket médio '+money(average)),
    metric('Produtos',money(data.total-data.shipping)),
    metric('Frete',money(data.shipping))
  );
  results.append(summary);
  if (!data.count) {
    results.append(element('p','Nenhuma venda confirmada neste intervalo. Use “Todo o histórico” para ver todas as vendas da loja.','hint'));
    return;
  }
  const periods = element('details',undefined,'card');
  periods.open = offset === 0 && data.periods.length <= 12;
  const list = element('ul',undefined,'period-list');
  for (const period of data.periods) {
    const row = element('li');
    row.append(element('span',periodLabel(period.period,query.get('grouping'))+' · '+period.count+' '+(period.count === 1 ? 'venda' : 'vendas')),revenueAmount(period.total));
    list.append(row);
  }
  periods.append(element('summary','Totais por período'),list);
  const heading = element('div',undefined,'card-head');
  heading.append(element('h2','Vendas confirmadas'),element('span',(offset+1)+'–'+Math.min(offset+25,data.count)+' de '+data.count,'hint'));
  results.append(periods,heading);

  for (const order of data.orders) {
    const card = element('article',undefined,'card sale-card');
    const head = element('div',undefined,'card-head');
    head.append(element('strong',order.customer || 'Cliente não informado'),revenueAmount(order.total));
    const date = new Date(order.sale_at).toLocaleString('pt-BR',{timeZone});
    const meta = element('div',undefined,'sale-meta');
    meta.append(element('span',(order.legacy_date?'Data do pedido: ':'Pago em ')+date));
    if (order.shipping) meta.append(element('span','Frete '+money(order.shipping)));
    meta.append(element('span','Código '+order.id.slice(0,8)));
    card.append(head,meta);
    if (order.items?.length) card.append(soldItems(order.items));
    card.append(fiscalControls(order));
    results.append(card);
  }

  const pager = element('div',undefined,'pager');
  if (offset > 0) pager.append(button('← Anterior',() => loadFinance(offset-25),'btn-secondary btn-small'));
  if (offset+25 < data.count) pager.append(button('Próxima →',() => loadFinance(offset+25),'btn-secondary btn-small'));
  results.append(pager);
}

async function loadFinance(offset = 0) {
  const current = ++request;
  results.replaceChildren();
  status.textContent = 'Consultando vendas…';
  results.setAttribute('aria-busy','true');
  try {
    const params = new URLSearchParams(query);
    params.set('offset',offset);
    const data = await api('finance?'+params);
    if (current !== request) return;
    render(data,offset);
    status.textContent = '';
  } catch (error) {
    if (current === request) status.textContent = error.message;
  } finally {
    if (current === request) results.removeAttribute('aria-busy');
  }
}

export function openFinance() {
  form.requestSubmit();
}

export function clearFinance() {
  request++;
  query = undefined;
  results.replaceChildren();
  results.removeAttribute('aria-busy');
  status.textContent = '';
}

form.addEventListener('submit',event => {
  event.preventDefault();
  clearFinance();
  if (dates.start.value > dates.end.value) {
    status.textContent = 'A data inicial deve ser anterior ou igual à data final.';
    return;
  }
  query = new URLSearchParams(new FormData(form));
  loadFinance();
});

byId('financeAll').addEventListener('click',() => {
  showAllHistory();
  form.requestSubmit();
});
