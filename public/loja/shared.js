export const byId = id => document.getElementById(id);
export const money = cents => new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(cents/100);
export const categories = ['Anéis','Brincos','Colares','Pulseiras','Conjuntos','Relógios'];
export function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}
export function button(text, handler, className = 'outline') {
  const node = element('button', text, className);
  node.type = 'button';
  node.addEventListener('click', handler);
  return node;
}
function showSoldPhoto(photo,description) {
  const dialog = element('dialog',undefined,'sold-photo-dialog');
  dialog.setAttribute('aria-label','Foto de '+description);
  const heading = element('div',undefined,'dialog-heading');
  const close = button('Fechar',() => dialog.close());
  close.autofocus = true;
  heading.append(element('h2',description),close);
  const image = element('img');
  image.alt = description;
  image.addEventListener('error',() => image.replaceWith(element('p','Não foi possível carregar a foto.')),{once:true});
  image.src = photo;
  dialog.append(heading,image);
  dialog.addEventListener('close',() => dialog.remove(),{once:true});
  document.body.append(dialog);
  dialog.showModal();
}

export function soldItems(items,products = []) {
  const list = element('ul',undefined,'sold-items');
  for (const item of items) {
    const row = element('li');
    const matches = item.image_url ? [] : products.filter(product =>
      item.product_id ? product.id === item.product_id : product.name === item.description
    );
    const photo = item.image_url || (matches.length === 1 ? matches[0].image_url : null);
    if (photo) {
      const preview = button('',() => showSoldPhoto(photo,item.description),'sold-photo-button');
      preview.setAttribute('aria-label','Ampliar foto de '+item.description);
      const image = element('img');
      image.alt = '';
      image.width = image.height = 64;
      image.loading = 'lazy';
      image.addEventListener('error',() => preview.remove(),{once:true});
      image.src = photo;
      preview.append(image);
      row.append(preview);
    }
    row.append(element('span',item.quantity+' × '+item.description+' · '+money(item.quantity*item.price)));
    list.append(row);
  }
  return list;
}
export async function api(action, body) {
  const response = await fetch('/api/'+action, body ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)} : {});
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error),{status:response.status});
  return result;
}
export function badge(text, tone) {
  return element('span', text, 'badge' + (tone ? ' ' + tone : ''));
}
