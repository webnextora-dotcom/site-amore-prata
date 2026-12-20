import {api,byId,element,money} from './shared.js?v=fotos-originais';

// Balanço de vendas: resumo de hoje, semana, mês e ano, com gráficos e os últimos pedidos.
// Usa o mesmo relatório do histórico de vendas (vendas com pagamento confirmado), agrupado por dia.

const timeZone = 'America/Sao_Paulo';
const dateParts = new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'});
const MONTHS = ['jan','fev','mar','abr','mai','jun','jul','ago','set','out','nov','dez'];
const status = byId('overviewStatus');
let request = 0;

const toDate = key => new Date(key+'T00:00:00Z');
const toKey = date => date.toISOString().slice(0,10);
const addDays = (date,days) => new Date(date.getTime()+days*86400000);
const minDate = (a,b) => a < b ? a : b;

function sum(byDay,from,to) {
  let total = 0, count = 0;
  for (const [day,value] of byDay) {
    if (day >= from && day <= to) { total += value.total; count += value.count; }
  }
  return {total,count};
}

function summaries(byDay,todayKey) {
  const today = toDate(todayKey);
  const year = today.getUTCFullYear();
  const month = today.getUTCMonth();
  const weekStart = addDays(today,-((today.getUTCDay()+6)%7));
  const monthStart = new Date(Date.UTC(year,month,1));
  const yearStart = new Date(Date.UTC(year,0,1));
  const prevMonthStart = new Date(Date.UTC(year,month-1,1));
  const prevMonthEnd = addDays(monthStart,-1);
  const prevYearStart = new Date(Date.UTC(year-1,0,1));
  const prevYearEnd = addDays(yearStart,-1);
  const elapsed = start => Math.round((today-start)/86400000);
  const rows = [
    ['Hoje','ontem',today,addDays(today,-1),addDays(today,-1)],
    ['Esta semana','semana passada',weekStart,addDays(weekStart,-7),addDays(weekStart,-1)],
    ['Este mês','mês passado',monthStart,prevMonthStart,prevMonthEnd],
    ['Este ano','ano passado',yearStart,prevYearStart,prevYearEnd]
  ];
  return rows.map(([label,previousLabel,start,prevStart,prevLimit]) => {
    const current = sum(byDay,toKey(start),todayKey);
    const prevEnd = minDate(addDays(prevStart,elapsed(start)),prevLimit);
    const previous = sum(byDay,toKey(prevStart),toKey(prevEnd));
    return {
      label,previousLabel,...current,previous:previous.total,
      change:previous.total ? (current.total-previous.total)/previous.total*100 : null
    };
  });
}

function chart(bars,{highlightLast = false,labelEvery = 1} = {}) {
  const max = Math.max(...bars.map(bar => bar.total),1);
  const wrap = element('div',undefined,'chart');
  const columns = element('div',undefined,'chart-bars');
  const labels = element('div',undefined,'chart-labels');
  bars.forEach((bar,index) => {
    const column = element('div',undefined,'chart-col'+(highlightLast && index === bars.length-1 ? ' last' : ''));
    column.tabIndex = 0;
    const sales = bar.count+' '+(bar.count === 1 ? 'venda' : 'vendas');
    column.setAttribute('aria-label',bar.title+': '+money(bar.total)+' em '+sales);
    const fill = element('div',undefined,'chart-bar');
    fill.style.height = (bar.total ? Math.max(bar.total/max*100,2) : 0)+'%';
    const tip = element('div',undefined,'chart-tip');
    tip.append(element('strong',money(bar.total)),' · '+sales,element('span',bar.title));
    column.append(fill,tip);
    columns.append(column);
    labels.append(element('span',index % labelEvery === 0 || index === bars.length-1 ? bar.label : ''));
  });
  wrap.append(columns,labels);
  return wrap;
}

function renderSummaries(rows) {
  const view = byId('summaries');
  view.replaceChildren();
  for (const row of rows) {
    const card = element('div',undefined,'card');
    const ticket = row.count ? Math.round(row.total/row.count) : 0;
    const change = element('p',undefined,'metric-change');
    if (row.change === null) {
      change.textContent = 'Sem vendas no mesmo trecho de '+row.previousLabel;
    } else {
      change.classList.add(row.change >= 0 ? 'up' : 'down');
      change.textContent = (row.change >= 0 ? '▲ ' : '▼ ')+Math.abs(row.change).toFixed(0)+'% contra '+row.previousLabel+' ('+money(row.previous)+')';
    }
    card.append(
      element('p',row.label,'metric-label'),
      element('p',money(row.total),'metric-value'),
      element('p',row.count+' '+(row.count === 1 ? 'venda' : 'vendas')+' · ticket médio '+money(ticket),'metric-sub'),
      change
    );
    view.append(card);
  }
}

function renderCharts(byDay,todayKey) {
  const today = toDate(todayKey);
  const days = [];
  for (let i = 29; i >= 0; i--) {
    const date = addDays(today,-i);
    const value = byDay.get(toKey(date)) ?? {total:0,count:0};
    days.push({...value,label:date.getUTCDate()+'/'+(date.getUTCMonth()+1),title:date.toLocaleDateString('pt-BR',{timeZone:'UTC'})});
  }
  const year = today.getUTCFullYear();
  const months = MONTHS.map((label,month) => {
    const prefix = year+'-'+String(month+1).padStart(2,'0');
    let total = 0, count = 0;
    for (const [day,value] of byDay) if (day.startsWith(prefix)) { total += value.total; count += value.count; }
    return {label,total,count,title:label+'/'+year};
  });
  byId('dailyChart').replaceChildren(chart(days,{highlightLast:true,labelEvery:5}));
  byId('monthlyTitle').textContent = 'Vendas por mês · '+year;
  byId('monthlyChart').replaceChildren(chart(months));
}

export async function openOverview({renderRecent,openPendingShipments}) {
  const current = ++request;
  const todayKey = dateParts.format(new Date());
  const start = (Number(todayKey.slice(0,4))-1)+'-01-01';
  status.textContent = 'Carregando o balanço…';
  byId('overviewPanel').setAttribute('aria-busy','true');
  try {
    const [report,recent,toShip] = await Promise.all([
      api('finance?'+new URLSearchParams({start,end:todayKey,grouping:'day',offset:'0'})),
      api('dashboard?ordersOnly=1&offset=0'),
      api('dashboard?ordersOnly=1&offset=0&payment=paid&delivery=pending')
    ]);
    if (current !== request) return;
    const byDay = new Map(report.periods.map(period => [String(period.period).slice(0,10),{total:Number(period.total),count:Number(period.count)}]));
    renderSummaries(summaries(byDay,todayKey));
    renderCharts(byDay,todayKey);
    renderRecent(byId('recentOrders'),recent.orders.slice(0,6));
    const alert = byId('toShip');
    const pending = toShip.orders.length;
    alert.hidden = !pending;
    alert.replaceChildren();
    if (pending) {
      const count = toShip.more ? 'Mais de 25' : String(pending);
      alert.append(element('span',count+(pending === 1 && !toShip.more ? ' pedido pago aguardando envio' : ' pedidos pagos aguardando envio')),element('strong','Ver pedidos →'));
      alert.onclick = openPendingShipments;
    }
    status.textContent = '';
  } catch (error) {
    if (current === request) status.textContent = error.message;
  } finally {
    if (current === request) byId('overviewPanel').removeAttribute('aria-busy');
  }
}

export function clearOverview() {
  request++;
  for (const id of ['summaries','dailyChart','monthlyChart','recentOrders']) byId(id).replaceChildren();
  byId('toShip').hidden = true;
  status.textContent = '';
}
