import {clearPaymentSetup,openPaymentSetup} from './admin-payments.js';
import {clearFinance,openFinance} from './admin-finance.js?v=fotos-rapidas';
import {clearOverview,openOverview} from './admin-overview.js?v=painel-novo';
import {api,badge,button,byId,categories,element,money,setPhoto,soldItems} from './shared.js?v=fundo-loja';
import {removeBackground} from './remove-background.js?v=1';

let openPaymentsOnLogin = new URLSearchParams(location.search).get('aba') === 'pagamentos';

const login = byId('login');
const editor = byId('editor');
const orderDialog = byId('orderDialog');
const productForm = byId('productForm');
const status = byId('status');
const orderFilters = byId('orderFilters');
const productFilters = byId('productFilters');
const sections = ['overview','orders','products','finance','payments'];
let offset = 0;
let products = [];
let openOrderId = null;
let latestLoad = 0;
let lastOrders = '';
let refreshingOrders = false;
let editingOrder = false;
const ordersView = byId('orders');
ordersView.addEventListener('input',() => { editingOrder = true; });

// Mensagens aparecem num aviso no rodapé e somem sozinhas depois de alguns segundos.
let statusTimer;
new MutationObserver(() => {
  clearTimeout(statusTimer);
  if (status.textContent) statusTimer = setTimeout(() => { status.textContent = ''; },7000);
}).observe(status,{childList:true,characterData:true,subtree:true});

for (const category of categories) {
  const label = element('label',undefined,'pill');
  const checkbox = element('input');
  checkbox.type = 'checkbox';
  checkbox.name = 'category';
  checkbox.value = category;
  label.append(checkbox,element('span',category));
  byId('productCategories').append(label);
}
for (const category of categories) productForm.elements.category.append(new Option(category,category));

const fulfillment = {pending:'Aguardando envio',shipped:'Enviado',delivered:'Entregue'};
const pickupStatus = {pending:'Preparando retirada',shipped:'Pronto para retirada',delivered:'Retirado'};
const fulfillmentTone = {pending:'accent',shipped:'info',delivered:'ok'};
const dateFormat = new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',day:'2-digit',month:'2-digit',year:'2-digit',hour:'2-digit',minute:'2-digit'});

function formBusy(form,busy) {
  form.querySelector('button').disabled = busy;
}

function showSession(signedIn) {
  byId('auth').hidden = signedIn;
  login.hidden = signedIn;
  byId('dashboard').hidden = !signedIn;
  if (!signedIn) {
    clearPaymentSetup();
    clearOverview();
    byId('paymentsTab').hidden = true;
    if (!byId('paymentsPanel').hidden) showSection('overview');
    clearFinance();
    ordersView.replaceChildren();
    byId('productList').replaceChildren();
    editor.close();
    orderDialog.close();
  }
}

const waitingQuote = order => order.shipping_requested && !order.shipping_method;

function orderBadges(order) {
  const wrap = element('div',undefined,'badges');
  if (order.payment_status === 'paid') {
    const pickup = order.customer.pickupStore;
    wrap.append(badge((pickup ? pickupStatus : fulfillment)[order.fulfillment],fulfillmentTone[order.fulfillment]));
  } else {
    wrap.append(badge(waitingQuote(order) ? 'Aguardando cotação' : 'Aguardando pagamento','warn'));
  }
  return wrap;
}

function orderLabel(order) {
  return order.order_number ? '#'+order.order_number : 'Pedido';
}

function orderForm(order,action,fields,label,success) {
  const form = element('form',undefined,'fields');
  for (const [caption,input] of fields) {
    const wrapper = element('label',caption);
    wrapper.append(input);
    form.append(wrapper);
  }
  const submit = element('button',label,'btn-secondary');
  form.append(submit);
  form.addEventListener('submit',async event => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    if (action === 'shipping-quote') {
      data.shipping = Math.round(Number(data.shipping)*100);
      data.days = Number(data.days);
    }
    submit.disabled = true;
    status.textContent = '';
    try {
      await api(action,{id:order.id,...data});
      await load();
      status.textContent = success;
    } catch(error) {
      status.textContent = error.message;
    } finally {
      submit.disabled = false;
    }
  });
  return form;
}

function shippingQuoteForm(order) {
  const method = Object.assign(element('select'),{name:'method',required:true});
  method.append(new Option('Selecione',''),new Option('PAC','PAC'),new Option('SEDEX','SEDEX'));
  const shipping = Object.assign(element('input'),{name:'shipping',type:'number',min:0,max:1000,step:'0.01',required:true});
  const days = Object.assign(element('input'),{name:'days',type:'number',min:1,max:90,required:true});
  const section = element('section');
  section.append(element('h3','Cotação dos Correios'));
  section.append(element('p','Origem: 64046-010 · Av. Raul Lopes, 1000, loja 443, segundo andar, Teresina–PI. Destino: '+order.customer.cep+'. Inclua o Valor Declarado no preço.'));
  section.append(orderForm(order,'shipping-quote',[
    ['Serviço',method],['Frete (R$)',shipping],['Prazo (dias úteis)',days]
  ],'Salvar cotação','Cotação salva. Compartilhe o link do pedido com o cliente.'));
  return section;
}

function trackingForm(order) {
  const input = Object.assign(element('input'),{
    name:'tracking',required:true,maxLength:13,pattern:'[A-Za-z]{2}[0-9]{9}[A-Za-z]{2}',value:order.tracking_code || ''
  });
  const section = element('section');
  section.append(element('h3','Rastreamento'));
  if (order.tracking_code) {
    const tracking = element('a','Rastrear nos Correios · '+order.tracking_code,'btn-ghost');
    tracking.href = 'https://rastreamento.correios.com.br/app/index.php';
    tracking.target = '_blank';
    tracking.rel = 'noopener noreferrer';
    section.append(tracking);
  }
  section.append(orderForm(order,'order-tracking',[['Código de rastreamento',input]],'Salvar rastreio','Código de rastreamento salvo.'));
  return section;
}

function renderOrderDetail(order) {
  const view = byId('orderDetail');
  byId('orderTitle').textContent = orderLabel(order)+' · '+money(order.total);
  const paid = order.payment_status === 'paid';
  const pickup = order.customer.pickupStore;
  const customer = order.customer;
  const head = element('div',undefined,'badges');
  head.append(badge(paid ? 'Pagamento confirmado' : waitingQuote(order) ? 'Aguardando cotação' : 'Aguardando pagamento',paid ? 'ok' : 'warn'));
  if (paid) head.append(badge((pickup ? pickupStatus : fulfillment)[order.fulfillment],fulfillmentTone[order.fulfillment]));
  head.append(element('span',dateFormat.format(new Date(order.created_at)),'hint'));

  const items = element('section');
  items.append(element('h3','Itens'),soldItems(order.items,products));

  const client = element('section');
  client.append(element('h3','Cliente'),element('p',customer.name),element('p',customer.email+' · '+customer.phone));

  const delivery = element('section');
  delivery.append(element('h3',pickup ? 'Retirada' : 'Entrega'));
  if (pickup) {
    delivery.append(element('p','Retirada grátis · '+pickup));
  } else {
    delivery.append(
      element('p',waitingQuote(order)?'Frete sob consulta':order.shipping_method?'Correios '+order.shipping_method+' · '+money(order.shipping)+' · '+order.shipping_days+' dia(s) úteis':'Frete '+money(order.shipping)),
      element('p',[customer.address,customer.number,customer.complement,customer.district,customer.city+' – '+customer.state,customer.cep].filter(Boolean).join(', '))
    );
  }
  view.replaceChildren(head,items,client,delivery);
  if (waitingQuote(order)) view.append(shippingQuoteForm(order));
  if (paid && !pickup) view.append(trackingForm(order));

  const actions = element('div',undefined,'actions');
  if (paid && order.fulfillment !== 'delivered') {
    const shipment = order.fulfillment === 'pending';
    const nextLabel = pickup ? (shipment?'Marcar como pronto para retirada':'Confirmar retirada') : (shipment?'Marcar como enviado':'Marcar como entregue');
    const update = button(nextLabel,async () => {
      update.disabled = true;
      try {
        await api('fulfillment',{id:order.id,fulfillment:shipment?'shipped':'delivered'});
        await load();
        status.textContent = 'Pedido atualizado.';
      } catch(error) { update.disabled = false; status.textContent = error.message; }
    },'btn');
    actions.append(update);
  }
  if (order.shipping_requested || pickup) {
    const url = new URL('/pedido?id='+encodeURIComponent(order.id),location.origin);
    actions.append(button('Copiar link do pedido',async () => {
      try {
        await navigator.clipboard.writeText(url.href);
        status.textContent = 'Link copiado. Envie ao cliente pelo canal de atendimento.';
      } catch {
        status.textContent = 'Não foi possível copiar. Abra o link do pedido e copie o endereço.';
      }
    },'btn-secondary'));
    const link = element('a','Abrir pedido ↗','btn-secondary');
    link.href = url.href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    actions.append(link);
  }
  if (actions.childElementCount) view.append(actions);
}

function openOrder(order) {
  openOrderId = order.id;
  renderOrderDetail(order);
  if (!orderDialog.open) orderDialog.showModal();
}
orderDialog.addEventListener('close',() => { openOrderId = null; });

// Tabela de pedidos, usada na aba Pedidos e (resumida) nos últimos pedidos do Balanço.
function ordersTable(list,{compact = false,empty}) {
  const table = element('table');
  const head = element('thead');
  const headRow = element('tr');
  const columns = compact
    ? [['Pedido'],['Cliente'],['Situação'],['Total','num']]
    : [['Pedido'],['Cliente'],['Data','hide-sm'],['Total'],['Situação'],['Entrega','hide-md']];
  for (const [caption,className] of columns) headRow.append(element('th',caption,className));
  head.append(headRow);
  const body = element('tbody');
  for (const order of list) {
    const row = element('tr');
    const open = button(orderLabel(order),() => openOrder(order),'link-button');
    open.setAttribute('aria-label','Abrir pedido '+(order.order_number ?? '')+' de '+order.customer.name);
    const number = element('td');
    number.append(open);
    const situation = element('td');
    situation.append(orderBadges(order));
    if (compact) {
      row.append(number,element('td',order.customer.name),situation,element('td',money(order.total),'num strong'));
    } else {
      const pickup = order.customer.pickupStore;
      const delivery = pickup ? 'Retirada · '+pickup : order.tracking_code ? order.tracking_code : order.shipping_method ? 'Correios '+order.shipping_method : waitingQuote(order) ? 'Frete sob consulta' : '—';
      row.append(number,element('td',order.customer.name),element('td',dateFormat.format(new Date(order.created_at)),'hide-sm'),
        element('td',money(order.total),'strong'),situation,element('td',delivery,'hide-md'));
    }
    body.append(row);
  }
  if (!list.length) {
    const row = element('tr',undefined,'empty-row');
    const cell = element('td',empty);
    cell.colSpan = columns.length;
    row.append(cell);
    body.append(row);
  }
  table.append(head,body);
  return table;
}

function renderRecent(view,list) {
  if (!list.length) {
    view.replaceChildren(element('p','Nenhum pedido ainda. Eles aparecem aqui assim que alguém comprar na loja.','hint'));
    return;
  }
  const wrap = element('div',undefined,'table-wrap');
  wrap.style.marginTop = '1rem';
  wrap.append(ordersTable(list,{compact:true,empty:''}));
  view.replaceChildren(wrap);
}

function renderOrders(list,more) {
  lastOrders = JSON.stringify([list,more]);
  editingOrder = false;
  const filtered = [...new FormData(orderFilters).values()].some(Boolean);
  ordersView.replaceChildren(ordersTable(list,{empty:filtered ? 'Nenhum pedido corresponde aos filtros.' : 'Nenhum pedido nesta página.'}));
  byId('prev').hidden = offset === 0;
  byId('next').hidden = !more;
  if (openOrderId && orderDialog.open) {
    const fresh = list.find(order => order.id === openOrderId);
    if (fresh) renderOrderDetail(fresh);
    else orderDialog.close();
  }
}

function edit(product) {
  productForm.reset();
  const fields = productForm.elements;
  byId('editorTitle').textContent = product ? 'Editar produto' : 'Novo produto';
  byId('editorStatus').textContent = '';
  // form.reset() keeps a hidden input's last value, so clear the id explicitly:
  // otherwise "Novo produto" after "Editar" would overwrite the edited product.
  fields.id.value = product?.id ?? '';
  cutout = null;
  byId('photoStatus').textContent = '';
  const photo = byId('editorPhoto');
  photo.hidden = !product?.image_url;
  if (product?.image_url) setPhoto(photo,product.image_url,[640]);
  else photo.removeAttribute('src');
  if (product) {
    for (const field of ['name','category','description']) fields[field].value = product[field] ?? '';
    fields.sku.value = product.sku ?? '';
    fields.stock_quantity.value = product.stock_quantity ?? '';
    fields.price.value = (product.price/100).toFixed(2);
    fields.compare_at_price.value = product.compare_at_price ? (product.compare_at_price/100).toFixed(2) : '';
    fields.active.checked = product.active;
  }
  editor.showModal();
}

const normalize = text => String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();

function renderProducts() {
  const filters = new FormData(productFilters);
  const selected = filters.getAll('category');
  const visibility = filters.getAll('visibility');
  const search = normalize(filters.get('q')).trim();
  const shown = products.filter(product =>
    (!selected.length || selected.includes(product.category)) &&
    (!visibility.length || visibility.includes(product.active ? 'published' : 'hidden')) &&
    (!search || normalize(product.name).includes(search) || normalize(product.sku).includes(search))
  );
  const published = products.filter(product => product.active).length;
  byId('productCount').textContent = products.length+' '+(products.length === 1 ? 'produto' : 'produtos')+' · '+published+' na loja. Produtos ocultos não aparecem na loja.';
  const table = element('table');
  const head = element('tr');
  for (const [caption,className] of [['Produto'],['Categoria','hide-sm'],['Valor'],['Estoque','hide-sm'],['Na loja'],['','num']]) head.append(element('th',caption,className));
  const thead = element('thead');
  thead.append(head);
  const body = element('tbody');
  for (const product of shown) {
    const row = element('tr',undefined,product.active ? undefined : 'muted');
    const cell = element('td');
    const info = element('div',undefined,'product-cell');
    if (product.image_url) {
      const image = element('img',undefined,'thumb');
      image.alt = '';
      image.loading = 'lazy';
      image.width = image.height = 48;
      image.addEventListener('error',() => { if (image.src.endsWith(product.image_url)) image.replaceWith(element('span',undefined,'thumb')); });
      setPhoto(image,product.image_url,[256]);
      info.append(image);
    } else {
      info.append(element('span',undefined,'thumb'));
    }
    const name = element('div');
    name.append(button(product.name,() => edit(product),'link-button'));
    if (product.sku) name.append(element('small','Código '+product.sku));
    if (product.stock_quantity === 0) name.append(badge('Esgotado','sold'));
    info.append(name);
    cell.append(info);
    const stock = product.stock_quantity == null ? element('td','—','hide-sm') : product.stock_quantity === 0 ? element('td','Esgotado','hide-sm out') : element('td',String(product.stock_quantity),'hide-sm');
    const visible = element('td');
    visible.append(badge(product.active ? 'Publicado' : 'Oculto',product.active ? 'ok' : undefined));
    const actions = element('td','','num');
    const wrap = element('div',undefined,'row-actions');
    const editProduct = button('Editar',() => edit(product),'btn-ghost');
    const remove = button('Excluir',async () => {
      if (!window.confirm('Excluir '+product.name+' do cadastro e do catálogo?')) return;
      editProduct.disabled = true;
      remove.disabled = true;
      status.textContent = '';
      try {
        await api('delete-product',{id:product.id});
      } catch(error) {
        editProduct.disabled = false;
        remove.disabled = false;
        status.textContent = error.message;
        return;
      }
      products = products.filter(item => item.id !== product.id);
      renderProducts();
      try {
        await load();
        status.textContent = 'Produto excluído.';
      } catch {
        status.textContent = 'Produto excluído. Atualize a página para recarregar o cadastro.';
      }
    },'btn-ghost btn-danger');
    wrap.append(editProduct,remove);
    actions.append(wrap);
    const price = element('td',undefined,'strong');
    if (product.compare_at_price > product.price) {
      price.append(element('s',money(product.compare_at_price),'was-price'),' ');
      price.append(money(product.price),' ',badge('-'+Math.round((1-product.price/product.compare_at_price)*100)+'%','ok'));
    } else {
      price.append(money(product.price));
    }
    row.append(cell,element('td',product.category,'hide-sm'),price,stock,visible,actions);
    body.append(row);
  }
  if (!shown.length) {
    const row = element('tr',undefined,'empty-row');
    const cell = element('td',products.length ? 'Nenhum produto corresponde aos filtros.' : 'Cadastre o primeiro produto para montar o catálogo.');
    cell.colSpan = 6;
    row.append(cell);
    body.append(row);
  }
  table.append(thead,body);
  byId('productList').replaceChildren(table);
}

function canRefreshOrders() {
  return !document.hidden && !byId('dashboard').hidden && !byId('ordersPanel').hidden && !orderDialog.open
    && !editingOrder && !ordersView.contains(document.activeElement) && !ordersView.hasAttribute('aria-busy');
}

async function load({background = false} = {}) {
  const request = background ? latestLoad : ++latestLoad;
  const query = new URLSearchParams({offset:String(offset)});
  if (background) query.set('ordersOnly','1');
  const filters = new FormData(orderFilters);
  const orderNumber = filters.get('orderNumber')?.trim();
  if (orderNumber) query.set('orderNumber',orderNumber);
  for (const name of ['payment','delivery']) {
    const values = filters.getAll(name);
    if (values.length) query.set(name,values.join(','));
  }
  if (!background) ordersView.setAttribute('aria-busy','true');
  try {
    const result = await api('dashboard?'+query);
    if (request !== latestLoad) return;
    if (background) {
      if (canRefreshOrders() && JSON.stringify([result.orders,result.more]) !== lastOrders) renderOrders(result.orders,result.more);
      return;
    }
    showSession(true);
    byId('paymentsTab').hidden = !result.paymentSetupAllowed;
    if (openPaymentsOnLogin && result.paymentSetupAllowed) {
      openPaymentsOnLogin = false;
      showSection('payments');
    }
    if (!result.paymentSetupAllowed && !byId('paymentsPanel').hidden) showSection('overview');
    products = result.products;
    renderOrders(result.orders,result.more);
    if (!byId('financePanel').hidden) openFinance();
    if (!byId('overviewPanel').hidden) openOverview(overviewHooks);
    renderProducts();
  } catch(error) {
    if (request !== latestLoad || background) return;
    showSession(false);
    if (error.status !== 401) status.textContent = error.message;
    throw error;
  } finally {
    if (!background && request === latestLoad) ordersView.removeAttribute('aria-busy');
  }
}

async function refreshOrders() {
  if (refreshingOrders || !canRefreshOrders()) return;
  refreshingOrders = true;
  try { await load({background:true}); }
  finally { refreshingOrders = false; }
}
setInterval(refreshOrders,3000);
document.addEventListener('visibilitychange',refreshOrders);

function reloadOrders() {
  offset = 0;
  load().catch(() => {});
}
orderFilters.addEventListener('change',event => {
  if (event.target.type === 'checkbox' && orderFilters.checkValidity()) reloadOrders();
});
orderFilters.addEventListener('submit',event => {
  event.preventDefault();
  reloadOrders();
});
orderFilters.addEventListener('reset',() => setTimeout(reloadOrders,0));
productFilters.addEventListener('input',renderProducts);
productFilters.addEventListener('change',renderProducts);
productFilters.addEventListener('submit',event => event.preventDefault());
productFilters.addEventListener('reset',() => setTimeout(renderProducts,0));

const overviewHooks = {
  renderRecent,
  openPendingShipments() {
    orderFilters.reset();
    for (const input of orderFilters.querySelectorAll('input[type=checkbox]')) {
      input.checked = (input.name === 'payment' && input.value === 'paid') || (input.name === 'delivery' && input.value === 'pending');
    }
    showSection('orders');
    setTimeout(reloadOrders,0);
  }
};

function showSection(name) {
  for (const section of sections) {
    byId(section+'Panel').hidden = section !== name;
    if (section === name) byId(section+'Tab').setAttribute('aria-current','page');
    else byId(section+'Tab').removeAttribute('aria-current');
  }
  if (name === 'overview') openOverview(overviewHooks);
  else clearOverview();
  if (name === 'finance') openFinance();
  else clearFinance();
  if (name === 'payments') openPaymentSetup();
  else clearPaymentSetup();
  window.scrollTo(0,0);
}
for (const name of sections) byId(name+'Tab').addEventListener('click',() => showSection(name));
byId('allOrders').addEventListener('click',() => showSection('orders'));

login.addEventListener('submit',async event => {
  event.preventDefault();
  formBusy(login,true);
  status.textContent = '';
  try {
    await api('login',Object.fromEntries(new FormData(login)));
    login.reset();
    await load();
  } catch(error) {status.textContent = error.message;}
  finally {formBusy(login,false);}
});
byId('logout').addEventListener('click',async () => {
  try {await api('logout',{});latestLoad++;showSession(false);status.textContent = '';offset = 0; products = [];}
  catch(error) {status.textContent = error.message;}
});
for (const [id,step] of [['prev',-25],['next',25]]) {
  byId(id).addEventListener('click',() => {offset += step;load().catch(() => {});});
}
byId('addProduct').addEventListener('click',() => edit());
// A new photo has its background removed in the browser as soon as it is chosen,
// so the store shows every product on the site's own background color.
let cutout = null;
function prepareCutout() {
  const file = productForm.elements.image.files[0];
  const message = byId('photoStatus');
  const photo = byId('editorPhoto');
  cutout = null;
  message.textContent = '';
  if (!file || !productForm.elements.removeBackground.checked) return;
  const job = {file,result:null};
  cutout = job;
  message.textContent = 'Tirando o fundo da foto… Na primeira vez pode levar até um minuto.';
  job.promise = removeBackground(file).then(image => {
    if (cutout !== job) return image;
    job.result = image;
    photo.src = image;
    photo.hidden = false;
    message.textContent = 'Fundo removido. Confira a prévia ao lado da foto.';
    return image;
  },error => {
    console.error('Background removal failed',error);
    if (cutout === job) message.textContent = 'Não foi possível tirar o fundo desta foto. Ela será enviada como está.';
    return null;
  });
}
productForm.elements.image.addEventListener('change',prepareCutout);
productForm.elements.removeBackground.addEventListener('change',prepareCutout);
// Phone photos can have 12 megapixels. Shrink them to at most 2000 pixels before
// uploading, so the upload is quick and the store page loads fast.
async function shrinkPhoto(file) {
  const readAsDataUrl = blob => new Promise((resolve,reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Não foi possível ler a foto.'));
    reader.readAsDataURL(blob);
  });
  let bitmap;
  try { bitmap = await createImageBitmap(file,{imageOrientation:'from-image'}); }
  catch { return readAsDataUrl(file); }
  const scale = Math.min(1,2000/Math.max(bitmap.width,bitmap.height));
  if (scale === 1 && file.size <= 1_500_000) {
    bitmap.close();
    return readAsDataUrl(file);
  }
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width*scale);
  canvas.height = Math.round(bitmap.height*scale);
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0,0,canvas.width,canvas.height);
  context.drawImage(bitmap,0,0,canvas.width,canvas.height);
  bitmap.close();
  return canvas.toDataURL('image/jpeg',0.88);
}
productForm.addEventListener('submit',async event => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(productForm));
  const file = data.image;
  delete data.image;
  delete data.removeBackground;
  data.active = productForm.elements.active.checked;
  data.price = Math.round(Number(data.price)*100);
  const previous = products.find(product => product.id === data.id);
  data.sku = data.sku.trim();
  if (!data.sku && previous?.sku == null) delete data.sku;
  else if (!data.sku) data.sku = null;
  if (data.compare_at_price === '' && previous?.compare_at_price == null) delete data.compare_at_price;
  else data.compare_at_price = data.compare_at_price === '' ? null : Math.round(Number(data.compare_at_price)*100);
  if (data.compare_at_price != null && data.compare_at_price <= data.price) {
    byId('editorStatus').textContent = 'O preço "de" precisa ser maior que o preço de venda.';
    return;
  }
  if (data.stock_quantity === '' && previous?.stock_quantity == null) delete data.stock_quantity;
  else data.stock_quantity = data.stock_quantity === '' ? null : Number(data.stock_quantity);
  const message = byId('editorStatus');
  message.textContent = '';
  formBusy(productForm,true);
  try {
    if (file.size) {
      if (!['image/jpeg','image/png','image/webp'].includes(file.type)) throw new Error('Envie uma foto JPG, PNG ou WebP.');
      const job = cutout?.file === file && productForm.elements.removeBackground.checked ? cutout : null;
      if (job && !job.result) message.textContent = 'Terminando de tirar o fundo da foto…';
      data.image = (job && await job.promise) || await shrinkPhoto(file);
      message.textContent = '';
      if (data.image.length > 4_000_000) throw new Error('A foto ficou grande demais. Tente outra foto.');
    }
    const {product} = await api('product',data);
    products = [product,...products.filter(item => item.id !== product.id)];
    productFilters.reset();
    renderProducts();
    editor.close();
    status.textContent = 'Produto salvo.';
  } catch(error) {
    message.textContent = error.status === 401 ? error.message+' Seus dados continuam no formulário: entre em outra aba e salve de novo.' : error.message;
  }
  finally {formBusy(productForm,false);}
});
const passwordSetup = byId('passwordSetup');
const authLink = new URLSearchParams(location.hash.slice(1));
let setupToken = ['invite','recovery'].includes(authLink.get('type')) && authLink.get('access_token');
if (authLink.has('access_token') || authLink.has('error_code')) {
  history.replaceState(null,'',location.pathname + location.search);
}

passwordSetup.addEventListener('submit',async event => {
  event.preventDefault();
  const {password,confirmation} = Object.fromEntries(new FormData(passwordSetup));
  if (password !== confirmation) {
    status.textContent = 'As senhas precisam ser iguais.';
    return;
  }
  formBusy(passwordSetup,true);
  status.textContent = '';
  try {
    await api('admin-password',{token:setupToken,password});
    setupToken = null;
    passwordSetup.reset();
    passwordSetup.hidden = true;
    showSession(false);
    status.textContent = 'Senha definida. Entre com seu e-mail e a nova senha.';
    login.elements.email.focus();
  } catch(error) {
    if (error.status === 401 || error.status === 403) {
      setupToken = null;
      passwordSetup.reset();
      passwordSetup.hidden = true;
      showSession(false);
    }
    status.textContent = error.message;
  } finally {
    formBusy(passwordSetup,false);
  }
});

if (setupToken) {
  passwordSetup.hidden = false;
} else {
  load().catch(() => {}).finally(() => {
    if (authLink.has('error_code')) status.textContent = 'O link é inválido ou expirou. Solicite um novo link de acesso.';
  });
}
