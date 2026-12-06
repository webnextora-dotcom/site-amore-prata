export const byId = id => document.getElementById(id);
export const money = cents => new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(cents/100);
export const categories = ['Anéis','Brincos','Colares','Pulseiras','Conjuntos'];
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
export function soldItems(items,products = []) {
  const list = element('ul',undefined,'sold-items');
  for (const item of items) {
    const row = element('li');
    const matches = item.image_url ? [] : products.filter(product =>
      item.product_id ? product.id === item.product_id : product.name === item.description
    );
    const photo = item.image_url || (matches.length === 1 ? matches[0].image_url : null);
    if (photo) {
      const image = element('img');
      image.alt = '';
      image.width = image.height = 64;
      image.loading = 'lazy';
      image.addEventListener('error',() => image.remove(),{once:true});
      image.src = photo;
      row.append(image);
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
