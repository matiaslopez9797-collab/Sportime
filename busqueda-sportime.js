import { CONFIG } from './assets/config.js';
import { ApiError, SportimeApi } from './assets/supabase-rest.js';

const CATALOG_PAGE_SIZE = 50;
const api = new SportimeApi();
const $ = selector => document.querySelector(selector);
const state = {
  products: [], cart: [], profile: null, settings: {}, orders: [],
  query: '', category: 'Todos', loading: true, cloudError: '',
  catalogLimit: CATALOG_PAGE_SIZE,
  adminTab: 'dashboard', adminProducts: [], adminOrders: [], adminProfiles: [],
  coupons: [], selectedAdminProduct: null, lastCatalogLoad: 0,
  adminMenuOpen: false, recentPurchase: null, checkoutSubmitting: false, receiptRequest: 0
};

function node(tag, props = {}, children = []) {
  const element = document.createElement(tag);
  Object.entries(props).forEach(([key, value]) => {
    if (value === undefined || value === null || value === false) return;
    if (key === 'class') element.className = value;
    else if (key === 'text') element.textContent = String(value);
    else if (key === 'value') element.value = value;
    else if (key === 'checked') element.checked = Boolean(value);
    else if (key === 'disabled') element.disabled = Boolean(value);
    else if (key === 'dataset') Object.entries(value).forEach(([name, item]) => { element.dataset[name] = item; });
    else if (key.startsWith('on') && typeof value === 'function') element.addEventListener(key.slice(2).toLowerCase(), value);
    else element.setAttribute(key, String(value));
  });
  const list = Array.isArray(children) ? children : [children];
  list.flat(Infinity).forEach(child => {
    if (child === undefined || child === null || child === false) return;
    element.append(child instanceof Node ? child : document.createTextNode(String(child)));
  });
  return element;
}

function replace(root, ...children) {
  root.replaceChildren(...children.flat(Infinity).filter(Boolean));
  return root;
}

function money(value) {
  return new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 2 }).format(Number(value) || 0);
}

function formatDate(value) {
  if (!value) return '-';
  return new Intl.DateTimeFormat('es-AR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

function normalized(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

function safeUrl(value) {
  if (!value) return '';
  try {
    const url = new URL(value, location.origin);
    if (url.origin === location.origin) return url.href;
    if (url.protocol === 'https:' && url.hostname === 'yvelpgtmmrkiewogumtd.supabase.co') return url.href;
  } catch { /* URL inválida */ }
  return '';
}

function toast(message, type = '') {
  const item = node('div', { class: `toast ${type}`, role: 'status', text: message });
  $('#toast-region').append(item);
  setTimeout(() => item.remove(), 4200);
}

function friendlyError(error) {
  const text = String(error?.message || error || 'Error desconocido');
  if (/invalid login credentials/i.test(text)) return 'Correo o contraseña incorrectos.';
  if (/email not confirmed/i.test(text)) return 'Primero confirmá tu correo electrónico.';
  if (/user already registered/i.test(text)) return 'Ese correo ya está registrado.';
  if (/failed to fetch|networkerror|load failed/i.test(text)) return 'No se pudo conectar. Revisá internet e intentá nuevamente.';
  if (/jwt expired|invalid jwt/i.test(text)) return 'La sesión venció. Volvé a ingresar.';
  return text.replace(/^Error:\s*/i, '');
}

function loading(show, message = 'Procesando…') {
  document.querySelector('.loading-overlay')?.remove();
  if (!show) return;
  document.body.append(node('div', { class: 'loading-overlay', role: 'status' },
    node('div', { class: 'loading-card' }, [node('div', { class: 'spinner' }), node('b', { text: message })])));
}

async function confirmAction(title, message) {
  const dialog = $('#confirm-dialog');
  $('#confirm-title').textContent = title;
  $('#confirm-message').textContent = message;
  dialog.showModal();
  return new Promise(resolve => dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), { once: true }));
}

function isStaff() { return ['admin', 'operator'].includes(state.profile?.role); }
function isOwner() { return state.profile?.role === 'admin'; }
function productPrice(product) { return Number(product.listPrice) > 0 ? Number(product.listPrice) : Number(product.cashPrice) || 0; }
function totalStock(product) { return product.variants.reduce((sum, item) => sum + Math.max(0, Number(item.stock) || 0), 0); }
function cartQuantity() { return state.cart.reduce((sum, item) => sum + Number(item.quantity || 0), 0); }
function cartTotal() { return state.cart.reduce((sum, item) => sum + productPrice(item.product) * item.quantity, 0); }

function mapProduct(row) {
  const details = Array.isArray(row.product_web_details) ? row.product_web_details[0] : row.product_web_details;
  const variants = (row.product_variants || []).filter(item => item.active !== false).map(item => ({
    id: item.id,
    name: [item.size || item.name || 'Único', item.color].filter(Boolean).join(' / '),
    barcode: String(item.barcode || ''),
    stock: Number(item.stock) || 0, size: String(item.size||''), color: String(item.color||''), rawName:String(item.name||''),
    sort: Number(item.sort_order) || 0
  })).sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));
  const images = (row.product_images || []).map(item => ({
    id: item.id, url: safeUrl(item.public_url), path: item.storage_path || '', alt: item.alt_text || '',
    primary: Boolean(item.is_primary), sort: Number(item.sort_order) || 0
  })).filter(item => item.url).sort((a, b) => Number(b.primary) - Number(a.primary) || a.sort - b.sort);
  return {
    id: row.id, sku: String(row.sku || ''), model: String(row.internal_code || row.sku || ''), name: String(details?.web_title || row.name || 'Producto'),
    baseName: String(row.name || ''), brand: String(row.brand || ''), category: String(row.category || 'Sin categoría'),
    subcategory: String(row.subcategory || ''), listPrice: Number(row.list_price) || 0,
    cashPrice: Number(row.cash_price) || 0, transferPrice: Number(details?.extra_data?.transfer_price) || Number(row.cash_price) || Number(row.list_price) || 0, installments: Number(row.installments_3) || 0,
    active: row.active !== false, published: details?.is_published !== false && row.status === 'published',
    description: String(details?.description || ''), shortDescription: String(details?.short_description || ''),
    slug: String(details?.slug || ''), featured: Boolean(details?.featured), isNew: Boolean(details?.new_product), hot: Boolean(details?.hot),
    sizeGuide: safeUrl(details?.size_guide_url), video: safeUrl(details?.video_url), seoTitle: String(details?.seo_title || ''),
    seoDescription: String(details?.seo_description || ''), extraData: details?.extra_data || {}, variants, images
  };
}

const catalogSelect = [
  'id','sku','internal_code','name','category','subcategory','brand','list_price','cash_price','installments_3','status','active','source_id',
  'product_variants(id,name,size,color,barcode,stock,active,sort_order)',
  'product_images(id,storage_path,public_url,alt_text,is_primary,sort_order)',
  'product_web_details(web_title,slug,description,short_description,is_published,featured,new_product,hot,size_guide_url,video_url,seo_title,seo_description,extra_data)'
].join(',');

async function loadCatalog(admin = false) {
  const query = { select: catalogSelect, order: 'name.asc' };
  if (!admin) { query.active = 'eq.true'; query.status = 'eq.published'; }
  const rows = await api.rest('products', { query, token: Boolean(api.session) });
  const products = rows.map(mapProduct).filter(product => admin || product.published);
  if (admin) state.adminProducts = products;
  else { state.products = products; state.lastCatalogLoad = Date.now();
    const search = $('#search-input');
    if (search === document.activeElement && search?.value) renderSearchSuggestions(search.value); }
  return products;
}

async function loadSettings() {
  const data = await api.rpc('get_sportime_storefront_settings', {}, { token: Boolean(api.session) });
  state.settings = data || {};
  document.title = `${state.settings.store_name || 'SPORTIME'} | Tienda online`;
  $('#legal-identity').textContent = [state.settings.business_name, state.settings.cuit ? `CUIT ${state.settings.cuit}` : '', state.settings.address].filter(Boolean).join(' · ');
}

async function loadProfile() {
  state.profile = api.user ? await api.profile() : null;
  updateAccountHeader();
}

function updateAccountHeader() {
  const loggedIn = Boolean(state.profile);
  $('#account-label').textContent = loggedIn ? (state.profile.full_name?.split(' ')[0] || 'Mi cuenta') : 'Iniciar sesión';
  $('#account-create-link').hidden = loggedIn;
  $('#account-divider').hidden = loggedIn;
}

async function loadCart() {
  if (!api.user) { state.cart = []; updateCartCount(); return; }
  const rows = await api.rest('cart_reservations', {
    query: { select: 'product_id,variant_id,quantity,expires_at', user_id: `eq.${api.user.id}`, order: 'created_at.asc' }
  });
  state.cart = rows.map(row => {
    const product = state.products.find(item => item.id === row.product_id) || state.adminProducts.find(item => item.id === row.product_id);
    const variant = product?.variants.find(item => item.id === row.variant_id);
    return product && variant ? { ...row, quantity: Number(row.quantity) || 0, product, variant } : null;
  }).filter(Boolean);
  updateCartCount();
}

function updateCartCount() { $('#cart-count').textContent = String(cartQuantity()); }

async function initialLoad() {
  state.loading = true;
  renderRoute();
  try {
    if (api.session) {
      try { await api.ensureFreshSession(); } catch { api.setSession(null); }
    }
    await Promise.all([loadCatalog(false), loadSettings()]);
    if (api.user) await loadProfile();
    await loadCart();
    state.cloudError = '';
  } catch (error) {
    console.error(error);
    state.cloudError = friendlyError(error);
  } finally {
    state.loading = false;
    renderRoute();
  }
}

function renderCategories() {
  const detected = [...new Set(state.products.map(storefrontCategory).filter(Boolean))];
  const preferred = ['INDUMENTARIA', 'SUPLEMENTOS', 'ACCESORIOS'];
  const categories = [...preferred.filter(category => detected.includes(category)), ...detected.filter(category => !preferred.includes(category)).sort()];
  const categoryButton = category => node('button', {
    type: 'button', class: state.category === category ? 'active' : '', text: categoryLabel(category),
    onclick: () => { state.category = category; state.catalogLimit = CATALOG_PAGE_SIZE; location.hash = '#catalogo'; renderRoute(); }
  });
  // Los nombres reales pueden ser largos. Con tres o más categorías usamos el
  // menú para que nunca ensanchen la pantalla del teléfono.
  if (categories.length <= 2) return replace($('#category-nav'), ['Todos', ...categories].map(categoryButton));

  const selected = state.category !== 'Todos' && categories.includes(state.category) ? categoryLabel(state.category) : '';
  const menu = node('details', { class: 'category-menu' }, [
    node('summary', { class: selected ? 'active' : '', text: selected ? `Categorías · ${selected}` : 'Categorías' }),
    node('div', { class: 'category-menu-panel' }, categories.map(categoryButton))
  ]);
  replace($('#category-nav'), categoryButton('Todos'), menu);
}

function categoryLabel(category) {
  return category === 'INDUMENTARIA / CALZADO' ? 'INDUMENTARIA' : category;
}

function publicHeroText(value) {
  const text = String(value || 'Suplementos, indumentaria y accesorios deportivos.');
  return text.replace(/indumentaria,\s*suplementos,\s*calzado\s*y\s*accesorios deportivos\.?/i, 'Suplementos, indumentaria y accesorios deportivos.');
}

function productCategory(product) {
  return String(product.category || 'Sin categoría').replace(/\s+/g, ' ').trim().toUpperCase();
}

function storefrontCategory(product) {
  const category = normalized(productCategory(product));
  if (['amino', 'barra proteica', 'creatina', 'suplementos'].includes(category)) return 'SUPLEMENTOS';
  if (['bolsa de hidratacion', 'shaker', 'accesorios'].includes(category)) return 'ACCESORIOS';
  return categoryLabel(productCategory(product));
}

function categoryDetail(product) {
  const category = categoryLabel(productCategory(product));
  const sub = String(product.subcategory || '').trim();
  return [...new Set([storefrontCategory(product), category, sub].filter(Boolean).map(part => part.toUpperCase()))].join(' · ');
}

function searchWords(value) {
  return normalized(value).split(/[^a-z0-9]+/).filter(Boolean);
}

function searchRank(product, words) {
  const name = searchWords(product.name).join(' ');
  const base = searchWords(product.baseName).join(' ');
  const metadata = searchWords([product.brand, product.model, product.sku, categoryDetail(product)].join(' ')).join(' ');
  const haystack = [name, base, metadata].join(' ');
  if (!words.length || !words.every(word => haystack.includes(word))) return 0;
  const phrase = words.join(' ');
  return 1 + (name === phrase ? 100 : name.startsWith(phrase) ? 50 : name.includes(phrase) ? 25 : 0)
    + (base.startsWith(phrase) ? 10 : 0)
    + words.filter(word => haystack.includes(' ' + word) || haystack.startsWith(word)).length
    + (totalStock(product) > 0 ? 2 : 0);
}

function moveSearchSuggestion(input, key) {
  if (input.getAttribute('aria-expanded') !== 'true') return false;
  const options = [...$('#search-suggestions').querySelectorAll('[role=option]')];
  if (!options.length) return false;
  const current = options.findIndex(option => option.id === input.getAttribute('aria-activedescendant'));
  if (key === 'Enter') {
    if (current < 0) return false;
    options[current].click();
    return true;
  }
  if (key !== 'ArrowDown' && key !== 'ArrowUp') return false;
  const next = current < 0 ? (key === 'ArrowDown' ? 0 : options.length - 1) : (current + (key === 'ArrowDown' ? 1 : options.length - 1)) % options.length;
  options.forEach((option, index) => {
    option.setAttribute('aria-selected', String(index === next));
    option.style.backgroundColor = index === next ? '#f1fad9' : '';
  });
  input.setAttribute('aria-activedescendant', options[next].id);
  options[next].scrollIntoView({block:'nearest'});
  return true;
}

function hideSearchSuggestions() {
  const box = $('#search-suggestions');
  if (box) { box.hidden = true; box.replaceChildren(); }
  $('#search-input')?.setAttribute('aria-expanded', 'false');
  $('#search-input')?.removeAttribute('aria-activedescendant');
}

function completeSearchPhrases(value) {
  const query = searchWords(value).join(' ');
  const results = new Map();
  for (const product of state.products) {
    const fields = [
      [categoryLabel(productCategory(product)), 60], [storefrontCategory(product), 50],
      [product.subcategory, 55], [product.brand, 40], [product.name, 30], [product.baseName, 26], [product.model, 8]
    ];
    for (const [field, weight] of fields) {
      const tokens = String(field || '').match(/[\p{L}\p{N}]+/gu) || [];
      for (let start = 0; start < tokens.length; start++) {
        for (let length = 1; length <= Math.min(6, tokens.length - start); length++) {
          const phrase = tokens.slice(start, start + length).join(' ').toLocaleLowerCase('es');
          const key = searchWords(phrase).join(' ');
          if (!key.startsWith(query) || key.length < query.length || phrase.length > 80) continue;
          const after = key.slice(query.length);
          if (key === query && query === searchWords(value).join(' ') && /\s$/.test(value)) continue;
          const priority = weight + (start === 0 ? 12 : 0) - (length - 1) * 4 + (after ? 2 : 0);
          const existing = results.get(key);
          if (!existing || priority > existing.priority) results.set(key, {phrase, priority});
        }
      }
    }
  }
  return [...results.values()].sort((a,b) => b.priority - a.priority || a.phrase.length-b.phrase.length || a.phrase.localeCompare(b.phrase,'es')).slice(0,6);
}

function applyPublicSearch(value) {
  const input = $('#search-input');
  input.value = String(value).trim().slice(0,80);
  state.query = input.value;
  state.category = 'Todos';
  state.catalogLimit = CATALOG_PAGE_SIZE;
  hideSearchSuggestions();
  location.hash = '#catalogo';
  renderRoute();
}

function renderSearchSuggestions(value) {
  const box = $('#search-suggestions'), input = $('#search-input');
  if (!box || !input || searchWords(value).join(' ').length < 2 || !state.lastCatalogLoad) return hideSearchSuggestions();
  input.removeAttribute('aria-activedescendant');
  const matches = completeSearchPhrases(value);
  if (!matches.length) {
    return hideSearchSuggestions();
  }
  replace(box, matches.map(({phrase}, index) => node('button', {
    id: `search-suggestion-${index}`, type: 'button', tabindex: '-1', role: 'option', 'aria-selected': 'false',
    class: 'search-suggestion', onclick: () => applyPublicSearch(phrase)
  }, [
    node('div', { class: 'search-suggestion-image', 'aria-hidden': 'true', text: '⌕' }),
    node('div', { class: 'search-suggestion-info' }, [node('b', { text: phrase })])
  ])));
  box.hidden = false;
  input.setAttribute('aria-expanded', 'true');
}

function productImage(product, className = '') {
  const image = product.images[0];
  if (image) return node('img', { src: image.url, alt: image.alt || product.name, loading: 'lazy', decoding: 'async', class: className });
  return node('div', { class: `product-placeholder ${className}`, 'aria-hidden': 'true', text: '◈' });
}

function productCard(product) {
  const badges = node('div', { class: 'badge-row' }, [
    product.isNew && node('span', { class: 'badge green', text: 'NUEVO' }),
    product.hot && node('span', { class: 'badge', text: 'HOT' }),
    product.featured && node('span', { class: 'badge', text: 'DESTACADO' })
  ]);
  const available = totalStock(product) > 0;
  const regularPrice = product.listPrice > 0 ? product.listPrice : productPrice(product);
  const cashPrice = product.cashPrice > 0 ? product.cashPrice : productPrice(product);
  return node('article', { class: 'product-card' }, [
    node('button', { class: 'product-image', type: 'button', 'aria-label': `Ver ${product.name}`, onclick: () => openProduct(product.id) }, [productImage(product), badges]),
    node('div', { class: 'product-body' }, [
      node('span', { class: 'product-brand', text: product.brand || 'SPORTIME' }),
      node('h3', { text: product.name }),
      node('div', { class: 'meta', text: [`Modelo ${product.model}`, categoryDetail(product)].filter(Boolean).join(' · ') }),
      node('div', { class: 'price', text: money(regularPrice) }),
      node('div', { class: 'payment-options' }, [
        node('div', { class: 'payment-pill cash' }, [node('small', { text: 'PRECIO EFECTIVO' }), node('b', { text: money(cashPrice) })]),
        node('div', { class: 'payment-pill transfer' }, [node('small', { text: 'TRANSFERENCIA' }), node('b', { text: money(product.transferPrice) })]),
        product.installments > 0 && node('div', { class: 'payment-installment' }, [node('span', { text: '3 cuotas sin interés de' }), node('b', { text: money(product.installments) })])
      ]),
      node('div', { class: `stock-status ${available ? '' : 'out'}`, text: available ? 'Disponible para compra' : 'Sin stock disponible' }),
      node('button', { class: 'button buy-button', type: 'button', disabled: !available, text: available ? 'COMPRAR' : 'SIN STOCK', onclick: () => openProduct(product.id) })
    ])
  ]);
}

function filteredProducts() {
  const q = searchWords(state.query);
  return state.products.filter(product => {
    const categoryMatch = state.category === 'Todos' || storefrontCategory(product) === state.category;
    return categoryMatch && (!q.length || searchRank(product, q) > 0);
  });
}

function renderHome() {
  const root = $('#app');
  const hero = node('section', { class: 'hero' }, node('div', { class: 'hero-content' }, [
    node('span', { class: 'eyebrow', text: state.settings.hero_kicker || 'TIENDA OFICIAL' }),
    node('h1', { text: state.settings.hero_title || 'Entrená fuerte. Elegí mejor.' }),
    node('p', { text: publicHeroText(state.settings.hero_text) }),
    node('div', { class: 'button-row' }, [
      node('a', { class: 'button primary', href: '#catalogo', text: state.settings.hero_button || 'VER CATÁLOGO' }),
      node('button', { class: 'button ghost', type: 'button', text: 'CONSULTAR POR WHATSAPP', onclick: openWhatsApp })
    ])
  ]));
  const heroImage = safeUrl(state.settings.hero_image);
  if (heroImage) hero.style.backgroundImage = `linear-gradient(90deg,rgba(5,8,6,.9),rgba(5,8,6,.28)),url("${heroImage}")`;
  const featured = state.products.filter(item => item.featured).slice(0, 8);
  const selection = featured.length ? featured : state.products.slice(0, 8);
  replace(root, hero, node('section', { class: 'section' }, [
    node('div', { class: 'section-head' }, node('div', {}, [node('h2', { text: 'Elegidos para vos' }), node('p', { text: 'Stock confirmado por el sistema de gestión.' })])),
    selection.length ? node('div', { class: 'product-grid' }, selection.map(productCard)) : node('div', { class: 'empty-state', text: 'Todavía no hay productos publicados.' })
  ]));
}

function renderCatalog() {
  const products = filteredProducts();
  const heading = node('div', { class: 'section-head' }, [
    node('div', {}, [
      node('h1', { text: state.category === 'Todos' ? 'Catálogo' : categoryLabel(state.category) }),
      node('p', { text: `${products.length} producto${products.length === 1 ? '' : 's'} encontrado${products.length === 1 ? '' : 's'}` })
    ]),
    state.query && node('button', { class: 'button secondary', type: 'button', text: `Limpiar búsqueda “${state.query}”`, onclick: () => {
      state.query = ''; state.catalogLimit = CATALOG_PAGE_SIZE; $('#search-input').value = ''; renderRoute();
    } })
  ]);
  const section = node('section', { class: 'section' }, heading);
  if (!products.length) {
    section.append(node('div', { class: 'empty-state' }, [
      node('h2', { text: 'No encontramos productos' }),
      node('p', { text: 'Probá con otro nombre, marca o categoría.' })
    ]));
  } else {
    const grid = node('div', { class: 'product-grid', id: 'catalog-products' },
      products.slice(0, state.catalogLimit).map(productCard));
    section.append(grid);
    if (products.length > CATALOG_PAGE_SIZE) {
      const count = node('p', { class: 'meta', role: 'status' });
      let shown = Math.min(products.length, state.catalogLimit);
      const more = node('button', { class: 'button secondary', type: 'button', 'aria-controls': 'catalog-products', text: 'Cargar más', onclick: () => {
        const next = products.slice(shown, shown + CATALOG_PAGE_SIZE).map(productCard);
        grid.append(...next);
        shown += next.length;
        state.catalogLimit = shown;
        updateCount();
        next[0]?.querySelector('button')?.focus({ preventScroll: true });
      } });
      function updateCount() {
        count.textContent = `Mostrando ${shown} de ${products.length} productos`;
        more.hidden = shown >= products.length;
      }
      updateCount();
      section.append(node('div', { class: 'catalog-pagination' }, [count, more]));
    }
  }
  replace($('#app'), section);
}

function renderLoading() {
  replace($('#app'), node('section', { class: 'section' }, [node('div', { class: 'skeleton-grid' }, [1,2,3,4].map(() => node('div', { class: 'skeleton' }))) ]));
}

function renderCloudError() {
  replace($('#app'), node('section', { class: 'section' }, node('div', { class: 'notice danger' }, [
    node('h1', { text: 'No se pudo abrir la tienda' }), node('p', { text: state.cloudError }),
    node('p', { text: 'La tienda no muestra datos locales viejos: primero debe validar catálogo, precios y stock en Supabase.' }),
    node('button', { class: 'button primary', type: 'button', text: 'REINTENTAR', onclick: initialLoad })
  ])));
}

const STORE_LOCATION = {
  address: 'Av. San Martín 853, Granadero Baigorria, Santa Fe',
  maps: 'https://maps.app.goo.gl/5gZvST6VyyXJJ5S77'
};

function directionsLink() {
  return node('a', {
    class: 'button secondary', href: STORE_LOCATION.maps, target: '_blank',
    rel: 'noopener noreferrer', text: 'Cómo llegar'
  });
}

function helpWhatsApp(label) {
  const url = storeWhatsAppUrl();
  return url && node('a', {
    class: 'button primary', href: url, target: '_blank', rel: 'noopener noreferrer', text: label
  });
}

function renderStaticPage(kind) {
  const defaultPrivacy = 'SPORTIME utiliza los datos solicitados para administrar cuentas, reservas, pedidos, entregas y atención posventa. Podés solicitar acceso, rectificación o supresión mediante los canales de contacto publicados. Las credenciales se gestionan con Supabase Auth y nunca se guardan como texto dentro de la página.';
  const defaultTerms = `Vendedor: ${state.settings.business_name || state.settings.store_name || 'SPORTIME'}${state.settings.cuit ? ` · CUIT ${state.settings.cuit}` : ''}. Los precios, el stock y el total se validan al confirmar el pedido. La compra queda sujeta a la forma de entrega, pago, cambios y devoluciones informadas en esta tienda.`;
  const copy = text => node('p', { class: 'legal-copy', text });
  const section = (title, children) => node('section', { class: 'help-section' }, [
    node('h2', { text: title }), ...children
  ]);
  const actions = (...children) => node('div', { class: 'button-row help-actions' }, children);
  let title;
  let content;
  if (kind === 'contacto') {
    title = 'Contacto';
    const raw = String(state.settings.whatsapp || '').replace(/\D/g, '');
    const phone = raw === '5493413953728' ? '+54 9 341 395-3728' : (raw ? '+' + raw : '');
    const email = String(state.settings.email || '').trim();
    content = [
      section('Atención por WhatsApp', [
        copy(phone ? 'Escribinos al ' + phone + ' para consultar por productos, pedidos o cambios.' : 'Consultá en el local por productos, pedidos o cambios.'),
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && copy('Correo electrónico: ' + email),
        actions(helpWhatsApp('Abrir WhatsApp'))
      ]),
      section('Nuestro local', [copy(STORE_LOCATION.address), actions(directionsLink())])
    ];
  } else if (kind === 'envios') {
    title = 'Envíos y retiros';
    const shipping = String(state.settings.shipping_policy || '').trim();
    content = [
      section('Retiro en el local', [
        copy('Elegí «Retiro en el local» al hacer tu pedido. Te avisamos cuando esté listo para retirar.'),
        copy(STORE_LOCATION.address), actions(directionsLink())
      ]),
      section('Envío a domicilio', [
        copy(shipping || 'Elegí «Envío a domicilio» al hacer tu pedido. Consultanos por la cobertura; el costo y el plazo se coordinan antes del despacho.'),
        actions(helpWhatsApp('Consultar por envíos'))
      ])
    ];
  } else if (kind === 'cambios') {
    title = 'Cambios y devoluciones';
    const returns = String(state.settings.returns_policy || '').trim();
    content = [
      section('Cómo hacer la consulta', [
        copy('Escribinos con el número de pedido o el comprobante de compra y contanos qué necesitás cambiar o devolver.'),
        copy(returns || 'Conservá el producto y el comprobante. Te indicamos el plazo y los pasos para tu caso.'),
        actions(helpWhatsApp('Consultar por un cambio o devolución'))
      ]),
      section('¿Querés arrepentirte de una compra online?', [
        node('a', { href: '#arrepentimiento', class: 'help-inline-link', text: 'Ir al botón de arrepentimiento' })
      ])
    ];
  } else {
    title = kind === 'privacidad' ? 'Privacidad y datos personales' : 'Términos de compra';
    content = [copy(kind === 'privacidad' ? state.settings.privacy_policy || defaultPrivacy : state.settings.terms_policy || defaultTerms)];
  }
  replace($('#app'), node('section', { class: 'section' }, node('div', { class: 'panel help-panel' }, [
    node('h1', { text: title }), ...content
  ])));
}

function renderWithdrawal() {
  const result = node('div', { class: 'form-error', role: 'alert' });
  const form = node('form', { class: 'form', onsubmit: async event => {
    event.preventDefault(); const data = new FormData(event.currentTarget); loading(true, 'Registrando solicitud…');
    try {
      const response = await api.rpc('submit_sportime_withdrawal_request', {
        p_order_number: data.get('order_number') ? Number(data.get('order_number')) : null,
        p_email: String(data.get('email') || '').trim().toLowerCase(),
        p_full_name: String(data.get('full_name') || '').trim(),
        p_phone: String(data.get('phone') || '').trim(),
        p_reason: String(data.get('reason') || '').trim()
      }, { token: Boolean(api.session) });
      result.className = 'notice success'; result.textContent = `Solicitud registrada. Número de gestión: ${response.request_number}. Guardalo como comprobante.`;
      event.currentTarget.reset();
    } catch (error) { result.className = 'form-error'; result.textContent = friendlyError(error); }
    finally { loading(false); }
  } }, [
    labeledInput('Número de pedido', { name: 'order_number', type: 'number', min: '1', inputmode: 'numeric' }),
    labeledInput('Nombre y apellido', { name: 'full_name', value: state.profile?.full_name || '', maxlength: '120', required: true }),
    labeledInput('Email usado en la compra', { name: 'email', type: 'email', value: state.profile?.email || '', maxlength: '254', required: true }),
    labeledInput('WhatsApp', { name: 'phone', type: 'tel', value: state.profile?.phone || '', maxlength: '30' }),
    node('label', { class: 'field' }, [node('span', { text: 'Detalle de la solicitud' }), node('textarea', { name: 'reason', rows: '5', maxlength: '1000', required: true })]),
    result, node('button', { class: 'button danger', type: 'submit', text: 'SOLICITAR ARREPENTIMIENTO' })
  ]);
  replace($('#app'), node('section', { class: 'section' }, [adminTitle('Botón de arrepentimiento', 'Podés solicitar la revocación de una compra sin necesidad de iniciar sesión.'), node('div', { class: 'panel' }, [node('p', { text: 'Completá el formulario. El sistema genera un número de gestión y SPORTIME continuará el trámite por tus datos de contacto.' }), form]) ]));
}

function storeWhatsAppUrl() {
  const number = String(state.settings.whatsapp || '').replace(/\D/g, '');
  return /^[1-9]\d{7,14}$/.test(number)
    ? `https://wa.me/${number}?text=${encodeURIComponent('Hola SPORTIME, quiero realizar una consulta.')}`
    : '';
}

function syncStoreWhatsApp(route) {
  const link = $('#store-whatsapp');
  const url = storeWhatsAppUrl();
  const visible = Boolean(url) && !state.loading && !state.cloudError
    && ['inicio', 'catalogo', 'contacto', 'envios', 'cambios', 'privacidad', 'terminos'].includes(route);
  link.hidden = !visible;
  if (visible) link.href = url;
  else link.removeAttribute('href');
  document.body.classList.toggle('has-store-whatsapp', visible);
}

function openWhatsApp() {
  const url = storeWhatsAppUrl();
  if (!url) return toast('El WhatsApp de la tienda todavía no está configurado.', 'error');
  window.open(url, '_blank', 'noopener,noreferrer');
}

function productShareKey(product) {
  return product.slug || product.id;
}

function productShareUrl(product) {
  const url = new URL(location.pathname, location.origin);
  url.searchParams.set('producto', productShareKey(product));
  url.hash = 'catalogo';
  return url.href;
}

async function shareProduct(product) {
  const url = productShareUrl(product);
  const text = `¡Mirá lo que encontré!\n${product.name} - ${money(productPrice(product))} en SPORTIME.`;
  try {
    if (navigator.share) {
      await navigator.share({ title: `${product.name} | SPORTIME`, text, url });
      return;
    }
    await navigator.clipboard.writeText(`${text}\n${url}`);
    toast('Enlace del producto copiado.', 'success');
  } catch (error) {
    if (error?.name === 'AbortError') return;
    try {
      const helper = node('textarea', { text: `${text}\n${url}` });
      helper.style.position = 'fixed'; helper.style.opacity = '0';
      document.body.append(helper); helper.select(); document.execCommand('copy'); helper.remove();
      toast('Enlace del producto copiado.', 'success');
    } catch { toast('No se pudo compartir el producto.', 'error'); }
  }
}

function openProduct(id) {
  const product = state.products.find(item => item.id === id);
  if (!product) return;
  const dialog = $('#product-dialog');
  let selected = product.variants.find(item => item.stock > 0) || product.variants[0];
  let quantity = 1;
  const content = $('#product-content');
  const render = () => {
    const variantButtons = product.variants.map(variant => node('button', {
      class: `variant-button ${selected?.id === variant.id ? 'active' : ''}`, type: 'button', disabled: variant.stock <= 0,
      text: variant.stock > 0 ? variant.name : `${variant.name} · agotado`, onclick: () => { selected = variant; quantity = 1; render(); }
    }));
    replace(content, node('div', { class: 'product-detail' }, [
      node('div', {}, [node('div', { class: 'detail-media' }, productImage(product)), product.sizeGuide && node('a', { class: 'button secondary', href: product.sizeGuide, target: '_blank', rel: 'noopener noreferrer', text: 'Ver guía de talles' })]),
      node('div', { class: 'detail-info' }, [
        node('span', { class: 'product-brand', text: product.brand || 'SPORTIME' }), node('h1', { text: product.name }),
        node('div', { class: 'meta', text: `Modelo ${product.model} · ${categoryDetail(product)}` }), node('div', { class: 'price', text: money(productPrice(product)) }),
        product.installments > 0 && node('p', { class: 'meta', text: `También disponible en 3 cuotas de ${money(product.installments)}` }),
        node('h3', { text: 'Elegí una variante' }), node('div', { class: 'variant-list' }, variantButtons.length ? variantButtons : node('span', { class: 'meta', text: 'Sin variantes disponibles' })),
        node('div', { class: 'stock-status', text: selected?.stock > 0 ? 'Disponible para compra' : 'Sin stock disponible' }),
        node('div', { class: 'button-row' }, [
          node('div', { class: 'quantity' }, [
            node('button', { type: 'button', text: '−', 'aria-label': 'Restar cantidad', onclick: () => { quantity = Math.max(1, quantity - 1); render(); } }),
            node('output', { text: quantity, 'aria-label': 'Cantidad' }),
            node('button', { type: 'button', text: '+', 'aria-label': 'Sumar cantidad', onclick: () => { quantity = Math.min(CONFIG.maxCartQuantity, selected?.stock || 1, quantity + 1); render(); } })
          ]),
          node('button', { class: 'button primary', type: 'button', disabled: !selected || selected.stock <= 0, text: 'AGREGAR AL CARRITO', onclick: async () => { await addToCart(product, selected, quantity); if (dialog.open) dialog.close(); } }),
          node('button', { class: 'button secondary share-product-button', type: 'button', text: '↗ COMPARTIR', onclick: () => shareProduct(product) })
        ]),
        node('hr'), node('h3', { text: 'Descripción' }), node('p', { class: 'description', text: product.description || 'Consultanos para conocer más detalles de este producto.' })
      ])
    ]));
  };
  render();
  dialog.showModal();
}

async function requireAccount() {
  if (api.user && state.profile) return true;
  openAccount('login');
  toast('Ingresá o creá tu cuenta para reservar productos.', 'error');
  return false;
}

async function addToCart(product, variant, amount) {
  if (!await requireAccount()) return;
  loading(true, 'Reservando stock…');
  try {
    for (let index = 0; index < amount; index += 1) {
      await api.rpc('reserve_sportime_cart_item_v3', { p_variant_id: variant.id, p_delta: 1 });
    }
    await Promise.all([loadCatalog(false), loadCart()]);
    renderCategories(); renderRoute(); openCart();
    toast('Producto reservado por 24 horas.', 'success');
  } catch (error) { toast(friendlyError(error), 'error'); }
  finally { loading(false); }
}

async function changeCart(item, delta) {
  loading(true, delta > 0 ? 'Actualizando reserva…' : 'Liberando stock…');
  try {
    await api.rpc('reserve_sportime_cart_item_v3', { p_variant_id: item.variant.id, p_delta: delta });
    await Promise.all([loadCatalog(false), loadCart()]);
    renderRoute(); renderCart();
  } catch (error) { toast(friendlyError(error), 'error'); }
  finally { loading(false); }
}

function openCart() { renderCart(); $('#cart-dialog').showModal(); }

function renderCart() {
  const root = $('#cart-content');
  if (!state.cart.length) return replace(root, node('div', { class: 'empty-state' }, [node('h3', { text: 'Tu carrito está vacío' }), node('p', { text: 'Agregá un producto para comenzar.' })]));
  const lines = state.cart.map(item => node('article', { class: 'cart-line' }, [
    item.product.images[0] ? node('img', { src: item.product.images[0].url, alt: '' }) : node('div', { class: 'cart-thumb', text: '◈' }),
    node('div', {}, [node('h3', { text: item.product.name }), node('div', { class: 'meta', text: item.variant.name }), node('b', { text: money(productPrice(item.product) * item.quantity) }), node('div', { class: 'reserve-time', text: `Reservado hasta ${formatDate(item.expires_at)}` })]),
    node('div', { class: 'quantity' }, [
      node('button', { type: 'button', text: '−', 'aria-label': 'Restar', onclick: () => changeCart(item, -1) }),
      node('output', { text: item.quantity }),
      node('button', { type: 'button', text: '+', 'aria-label': 'Sumar', disabled: item.quantity >= CONFIG.maxCartQuantity || item.variant.stock <= 0, onclick: () => changeCart(item, 1) })
    ])
  ]));
  replace(root, lines, node('div', { class: 'cart-total' }, [node('span', { text: 'Total' }), node('span', { text: money(cartTotal()) })]),
    node('button', { class: 'button primary', type: 'button', text: 'FINALIZAR COMPRA', onclick: () => { $('#cart-dialog').close(); location.hash = '#checkout'; } }));
}

function authHeader(title) {
  return node('div', { class: 'auth-brand' }, [node('div', { class: 'brand' }, [node('span', { text: 'SPOR' }), node('strong', { text: 'TIME' })]), node('p', { class: 'meta', text: title })]);
}

function openAccount(mode = 'login') {
  const dialog = $('#account-dialog');
  const root = $('#account-content');
  if (state.profile) {
    replace(root, authHeader('Cuenta conectada'), node('h2', { text: `Hola, ${state.profile.full_name || 'cliente'}` }),
      node('p', { class: 'meta', text: state.profile.email }),
      node('div', { class: 'button-row' }, [
        node('button', { class: 'button primary', type: 'button', text: isStaff() ? 'ABRIR GESTIÓN EMPRESARIAL' : 'VER MI CUENTA', onclick: () => { dialog.close(); if (isStaff()) location.assign(new URL('./gestion.html', location.href).href); else location.hash = '#cuenta'; } }),
        ...(isStaff() ? [node('button', { class: 'button secondary', type: 'button', text: 'ADMINISTRAR ECOMMERCE', onclick: () => { dialog.close(); location.hash = '#admin'; } })] : []),
        node('button', { class: 'button secondary', type: 'button', text: 'CERRAR SESIÓN', onclick: logout })
      ]));
  } else renderAuthForm(mode);
  dialog.showModal();
}

function authTabs(active) {
  return node('div', { class: 'auth-tabs' }, ['login','register'].map(mode => node('button', {
    type: 'button', class: active === mode ? 'active' : '', text: mode === 'login' ? 'Ingresar' : 'Registrarse', onclick: () => renderAuthForm(mode)
  })));
}

function labeledInput(label, attrs = {}) {
  const input = node('input', attrs);
  return node('label', { class: `field ${attrs.class || ''}` }, [node('span', { text: label }), input]);
}

function renderAuthForm(mode, { confirmationPending = false } = {}) {
  const root = $('#account-content');
  const error = node('div', { class: 'form-error', role: 'alert' });
  if (mode === 'register') {
    const form = node('form', { class: 'form', onsubmit: async event => {
      event.preventDefault(); error.textContent = '';
      const data = new FormData(event.currentTarget);
      const password = String(data.get('password') || '');
      if (password.length < 10) { error.textContent = 'La contraseña debe tener al menos 10 caracteres.'; return; }
      const metadata = { full_name: data.get('full_name'), dni: data.get('dni'), birth_date: data.get('birth_date'), phone: data.get('phone'), address: data.get('address') };
      loading(true, 'Creando tu cuenta…');
      try {
        const result = await api.signUp(String(data.get('email')).trim().toLowerCase(), password, metadata);
        if (result.access_token) { await afterLogin(); $('#account-dialog').close(); toast('Cuenta creada correctamente.', 'success'); }
        else { renderAuthForm('login', { confirmationPending: true }); }
      } catch (e) { error.textContent = friendlyError(e); }
      finally { loading(false); }
    } }, [
      labeledInput('Nombre y apellido', { name: 'full_name', autocomplete: 'name', maxlength: '120', required: true }),
      labeledInput('DNI', { name: 'dni', inputmode: 'numeric', minlength: '7', maxlength: '12', required: true }),
      labeledInput('Fecha de nacimiento', { name: 'birth_date', type: 'date', autocomplete: 'bday', required: true }),
      labeledInput('Email', { name: 'email', type: 'email', autocomplete: 'email', maxlength: '254', required: true }),
      labeledInput('WhatsApp', { name: 'phone', type: 'tel', autocomplete: 'tel', maxlength: '30', required: true }),
      labeledInput('Dirección', { name: 'address', autocomplete: 'street-address', maxlength: '240' }),
      labeledInput('Contraseña', { name: 'password', type: 'password', autocomplete: 'new-password', minlength: '10', maxlength: '128', required: true }),
      node('small', { class: 'field-help', text: 'Usá al menos 10 caracteres. No reutilices una contraseña de otra cuenta.' }), error,
      node('button', { class: 'button primary', type: 'submit', text: 'CREAR CUENTA' })
    ]);
    replace(root, authHeader('Creá una cuenta segura'), authTabs(mode),
      node('p', { class: 'auth-confirmation-note', text: 'Te vamos a enviar un correo con un enlace para confirmar tu cuenta antes de iniciar sesión.' }), form);
  } else {
    const form = node('form', { class: 'form', onsubmit: async event => {
      event.preventDefault(); error.textContent = '';
      const data = new FormData(event.currentTarget); loading(true, 'Verificando acceso…');
      try { await api.signIn(String(data.get('email')).trim().toLowerCase(), String(data.get('password'))); await afterLogin(); $('#account-dialog').close(); toast('Sesión iniciada.', 'success'); }
      catch (e) { error.textContent = friendlyError(e); }
      finally { loading(false); }
    } }, [
      labeledInput('Email', { name: 'email', type: 'email', autocomplete: 'username', maxlength: '254', required: true }),
      labeledInput('Contraseña', { name: 'password', type: 'password', autocomplete: 'current-password', maxlength: '128', required: true }), error,
      node('button', { class: 'button primary', type: 'submit', text: 'INGRESAR' }),
      node('button', { class: 'button secondary', type: 'button', text: 'OLVIDÉ MI CONTRASEÑA', onclick: renderPasswordReset })
    ]);
    replace(root, authHeader('Acceso a tu cuenta'), authTabs(mode),
      confirmationPending ? node('p', { class: 'auth-confirmation-note', role: 'status', text: 'Revisá tu correo y tocá «Confirmar mi cuenta». Si no lo encontrás, fijate en la carpeta de spam.' }) : null, form);
  }
}

function renderPasswordReset() {
  const root = $('#account-content');
  const message = node('div', { class: 'form-error', role: 'alert' });
  replace(root, authHeader('Recuperar contraseña'), node('form', { class: 'form', onsubmit: async event => {
    event.preventDefault(); const email = String(new FormData(event.currentTarget).get('email')).trim().toLowerCase();
    loading(true, 'Enviando correo…');
    try { await api.resetPassword(email); message.className = 'form-success'; message.textContent = 'Si el correo existe, recibirás las instrucciones para recuperar el acceso.'; }
    catch (e) { message.textContent = friendlyError(e); }
    finally { loading(false); }
  } }, [labeledInput('Email', { name: 'email', type: 'email', autocomplete: 'email', required: true }), message, node('button', { class: 'button primary', type: 'submit', text: 'ENVIAR INSTRUCCIONES' }), node('button', { class: 'button secondary', type: 'button', text: 'VOLVER', onclick: () => renderAuthForm('login') })]));
}

function renderNewPassword() {
  const dialog = $('#account-dialog');
  const root = $('#account-content');
  const message = node('div', { class: 'form-error', role: 'alert' });
  const form = node('form', { class: 'form', onsubmit: async event => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const password = String(data.get('password') || '');
    const confirmation = String(data.get('confirmation') || '');
    if (password.length < 10) { message.textContent = 'La contraseña debe tener al menos 10 caracteres.'; return; }
    if (password !== confirmation) { message.textContent = 'Las contraseñas no coinciden.'; return; }
    loading(true, 'Actualizando contraseña…');
    try {
      await api.updatePassword(password);
      await afterLogin();
      dialog.close();
      toast('Contraseña actualizada. Tu sesión quedó iniciada.', 'success');
    } catch (error) { message.textContent = friendlyError(error); }
    finally { loading(false); }
  } }, [
    labeledInput('Nueva contraseña', { name: 'password', type: 'password', autocomplete: 'new-password', minlength: '10', maxlength: '128', required: true }),
    labeledInput('Repetir contraseña', { name: 'confirmation', type: 'password', autocomplete: 'new-password', minlength: '10', maxlength: '128', required: true }),
    node('small', { class: 'field-help', text: 'Usá al menos 10 caracteres y una clave que no utilices en otros servicios.' }),
    message,
    node('button', { class: 'button primary', type: 'submit', text: 'GUARDAR NUEVA CONTRASEÑA' })
  ]);
  replace(root, authHeader('Crear nueva contraseña'), form);
  dialog.showModal();
}

async function afterLogin() {
  await Promise.all([loadProfile(), loadCatalog(false), loadSettings()]);
  await loadCart();
  renderCategories(); renderRoute();
}

async function logout() {
  loading(true, 'Cerrando sesión…');
  try { await api.signOut(); state.profile = null; state.cart = []; state.orders = []; state.recentPurchase = null; await loadSettings(); updateAccountHeader(); $('#account-dialog').close(); location.hash = '#inicio'; renderRoute(); toast('Sesión cerrada.', 'success'); }
  finally { loading(false); }
}

function inputFromProfile(label, name, type = 'text', required = false) {
  return labeledInput(label, { name, type, value: state.profile?.[name] || '', maxlength: type === 'email' ? '254' : '240', required, readonly: type === 'email' });
}

async function loadMyOrders() {
  if (!api.user) return [];
  state.orders = await api.rest('orders', { query: { select: '*,order_items(*)', user_id: `eq.${api.user.id}`, order: 'created_at.desc' } });
  return state.orders;
}

function orderStatus(value) {
  return ({pending:'Pendiente',confirmed:'Confirmado',preparing:'Preparando',shipped:'Enviado',delivered:'Entregado',cancelled:'Cancelado'})[value] || value || 'Pendiente';
}

function orderPaymentLabel(order) {
  if (order.delivery_data?.requested_payment === 'mercado_pago_test') return 'Mercado Pago · prueba';
  return ({ transfer: 'Transferencia', cash: 'Efectivo' })[order.payment_method] || order.payment_method || '-';
}

function receiptPath(id) {
  return /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(String(id || '')) ? `#pedido?id=${id}` : '';
}

function orderCard(order) {
  return node('article', { class: 'order-card' }, [
    node('div', { class: 'order-head' }, [node('div', {}, [node('b', { text: `Pedido #${order.order_number}` }), node('div', { class: 'meta', text: formatDate(order.created_at) })]), node('div', {}, [node('span', { class: `status ${order.status}`, text: orderStatus(order.status) }), node('div', { class: 'price', text: money(order.total) })])]),
    ...(order.order_items || []).map(item => node('div', { class: 'summary-line' }, [node('span', { text: [`${item.quantity} × ${item.product_name}`, item.variant_name].filter(Boolean).join(' · ') }), node('b', { text: money(item.line_total) })])),
    receiptPath(order.id) && node('a', { class: 'button secondary order-detail-action', href: receiptPath(order.id), text: 'Ver detalle', 'aria-label': `Ver detalle del pedido ${order.order_number}` })
  ]);
}

async function renderAccountPage() {
  if (!api.user || !state.profile) { openAccount('login'); location.hash = '#inicio'; return; }
  const root = $('#app');
  replace(root, node('section', { class: 'section' }, node('div', { class: 'notice', text: 'Cargando tu cuenta…' })));
  let ordersFailed = false;
  try { await loadMyOrders(); } catch { ordersFailed = true; }
  if (location.hash.slice(1).split('?')[0] !== 'cuenta' || !state.profile) return;
  const formMessage = node('div', { class: 'form-error', role: 'alert' });
  const profileForm = node('form', { class: 'form', onsubmit: async event => {
    event.preventDefault(); const data = new FormData(event.currentTarget); loading(true, 'Guardando tus datos…');
    try {
      await api.rpc('update_my_sportime_profile', { p_full_name: data.get('full_name'), p_phone: data.get('phone'), p_dni: data.get('dni'), p_birth_date: data.get('birth_date') || null, p_address: data.get('address') });
      await loadProfile(); formMessage.className = 'form-success'; formMessage.textContent = 'Datos actualizados.';
    } catch (error) { formMessage.className = 'form-error'; formMessage.textContent = friendlyError(error); }
    finally { loading(false); }
  } }, [inputFromProfile('Nombre y apellido','full_name','text',true), inputFromProfile('Email','email','email'), inputFromProfile('WhatsApp','phone','tel',true), inputFromProfile('DNI','dni','text',true), inputFromProfile('Fecha de nacimiento','birth_date','date'), inputFromProfile('Dirección','address'), formMessage, node('button', { class: 'button primary', type: 'submit', text: 'GUARDAR DATOS' })]);
  replace(root, node('section', { class: 'section' }, [
    node('div', { class: 'section-head' }, node('div', {}, [node('h1', { text: 'Mi cuenta' }), node('p', { text: state.profile.email })])),
    node('div', { class: 'account-grid' }, [node('div', { class: 'panel' }, [node('h2', { text: 'Mis compras' }), ordersFailed ? node('p', { class: 'meta', text: 'No pudimos cargar tus pedidos. Volvé a intentar.' }) : state.orders.length ? state.orders.map(orderCard) : node('p', { class: 'meta', text: 'Todavía no realizaste compras.' })]), node('div', { class: 'panel' }, [node('h2', { text: 'Mis datos' }), profileForm])])
  ]));
}

function checkoutSummary() {
  const items = state.cart.map(item => node('article', { class: 'checkout-product' }, [
    node('div', { class: 'checkout-product-image' }, [
      item.product.images[0]
        ? node('img', { src: item.product.images[0].url, alt: item.product.name, loading: 'lazy', decoding: 'async' })
        : node('div', { class: 'product-placeholder', 'aria-hidden': 'true', text: '◈' }),
      node('span', { class: 'checkout-quantity', text: item.quantity })
    ]),
    node('div', { class: 'checkout-product-info' }, [
      node('b', { text: item.product.name }),
      node('span', { text: item.variant.name || 'Único' }),
      node('small', { text: `${item.quantity} × ${money(productPrice(item.product))}` })
    ]),
    node('strong', { class: 'checkout-product-price', text: money(productPrice(item.product) * item.quantity) })
  ]));
  return node('aside', { class: 'panel summary' }, [node('h2', { text: 'Tu compra' }), node('div', { class: 'checkout-products' }, items), node('div', { class: 'summary-line summary-total' }, [node('span', { text: 'Total' }), node('span', { text: money(cartTotal()) })]), node('p', { class: 'meta', text: 'El servidor valida nuevamente precios, cupones y stock al confirmar.' })]);
}

function renderCheckout() {
  if (!api.user || !state.profile) { openAccount('login'); location.hash = '#inicio'; return; }
  if (!state.cart.length) { location.hash = '#catalogo'; toast('El carrito está vacío.', 'error'); return; }
  const message = node('div', { class: 'form-error', role: 'alert' });
  const form = node('form', { class: 'form', onsubmit: submitCheckout }, [
    node('div', { class: 'form-grid' }, [
      labeledInput('Nombre y apellido', { name: 'full_name', value: state.profile.full_name || '', maxlength: '120', required: true }),
      labeledInput('DNI/CUIT', { name: 'dni', value: state.profile.dni || '', maxlength: '16', required: true }),
      labeledInput('Email', { name: 'email', type: 'email', value: state.profile.email || '', readonly: true }),
      labeledInput('WhatsApp', { name: 'phone', type: 'tel', value: state.profile.phone || '', maxlength: '30', required: true }),
      labeledInput('Domicilio de facturación', { name: 'billing_address', value: state.profile.address || '', maxlength: '240', class: 'full', required: true })
    ]),
    node('h3', { text: 'Entrega' }), node('div', { class: 'choice-list' }, [
      node('label', { class: 'choice' }, [node('input', { type: 'radio', name: 'delivery', value: 'pickup', checked: true }), node('span', {}, [node('b', { text: 'Retiro en el local' }), node('small', { class: 'meta', text: ' Te avisaremos cuando esté listo.' })])]),
      node('label', { class: 'choice' }, [node('input', { type: 'radio', name: 'delivery', value: 'shipping' }), node('span', {}, [node('b', { text: 'Envío a domicilio' }), node('small', { class: 'meta', text: ' El costo se coordina antes del despacho.' })])])
    ]),
    labeledInput('Dirección de entrega (obligatoria si elegís envío)', { name: 'shipping_address', value: state.profile.address || '', maxlength: '240' }),
    node('label', { class: 'field' }, [node('span', { text: 'Indicaciones' }), node('textarea', { name: 'notes', maxlength: '500', rows: '3' })]),
    node('h3', { text: 'Forma de pago' }), node('div', { class: 'choice-list' }, [
      node('label', { class: 'choice' }, [node('input', { type: 'radio', name: 'payment', value: 'transfer', checked: true }), node('span', {}, [node('b', { text: 'Transferencia' }), node('small', { class: 'meta', text: ' Recibirás los datos al confirmar.' })])]),
      node('label', { class: 'choice' }, [node('input', { type: 'radio', name: 'payment', value: 'cash' }), node('span', {}, [node('b', { text: 'Efectivo' }), node('small', { class: 'meta', text: ' Disponible para retiro en el local.' })])]),
      isOwner() && node('label', { class: 'choice payment-test' }, [node('input', { type: 'radio', name: 'payment', value: 'mercado_pago_test' }), node('span', {}, [node('b', { text: 'Mercado Pago · MODO PRUEBA' }), node('small', { class: 'meta', text: ' Solo visible para el administrador principal. No genera cobros reales.' })])])
    ]),
    labeledInput('Cupón de descuento', { name: 'coupon', maxlength: '40', autocapitalize: 'characters' }),
    node('label', { class: 'legal-check' }, [node('input', { name: 'terms', type: 'checkbox', required: true }), node('span', { text: 'Confirmo que los datos son correctos y acepto las condiciones de compra, cambios y privacidad.' })]),
    message, node('button', { class: 'button primary', type: 'submit', text: 'CONFIRMAR PEDIDO' })
  ]);
  form._message = message;
  replace($('#app'), node('section', { class: 'section' }, [node('div', { class: 'section-head' }, node('div', {}, [node('h1', { text: 'Finalizá tu compra' }), node('p', { text: 'Pedido seguro vinculado con SPORTIME.' })])), node('div', { class: 'checkout-layout' }, [node('div', { class: 'panel' }, form), checkoutSummary()]) ]));
}

async function submitCheckout(event) {
  event.preventDefault();
  if (state.checkoutSubmitting) return;
  const form = event.currentTarget, data = new FormData(form), delivery = data.get('delivery'), payment = data.get('payment');
  const buyerId = api.user?.id;
  const checkoutHash = location.hash;
  form._message.textContent = '';
  if (delivery === 'shipping' && !String(data.get('shipping_address') || '').trim()) { form._message.textContent = 'Ingresá la dirección de entrega.'; return; }
  const items = state.cart.map(item => ({ variant_id: item.variant.id, quantity: item.quantity }));
  const previewItems = state.cart.map(item => ({ product_name: item.product.name, variant_name: item.variant.name, quantity: item.quantity }));
  const submit = form.querySelector('[type="submit"]');
  let token = sessionStorage.getItem('sportime.checkout.token');
  if (!token) { token = crypto.randomUUID(); sessionStorage.setItem('sportime.checkout.token', token); }
  state.checkoutSubmitting = true;
  if (submit) submit.disabled = true;
  loading(true, 'Validando stock y registrando pedido…');
  try {
    await api.rpc('update_my_sportime_profile', { p_full_name: data.get('full_name'), p_phone: data.get('phone'), p_dni: data.get('dni'), p_birth_date: state.profile.birth_date || null, p_address: data.get('billing_address') });
    // La función SQL existente sólo admite efectivo o transferencia. Conservamos
    // el medio solicitado por separado para iniciar y auditar el pago de prueba.
    const rpcPayment = payment === 'mercado_pago_test' ? 'transfer' : payment;
    const result = await api.rpc('place_sportime_order_v4', {
      p_items: items,
      p_delivery_data: { delivery, payment: rpcPayment, requested_payment: payment, address: String(data.get('shipping_address') || '').trim(), billing_address: String(data.get('billing_address') || '').trim(), notes: String(data.get('notes') || '').trim(), source: 'sportime_web_secure' },
      p_coupon_code: String(data.get('coupon') || '').trim().toUpperCase() || null,
      p_checkout_token: token
    });
    if (payment === 'mercado_pago_test') {
      loading(true, 'Abriendo Mercado Pago en modo prueba…');
      const preference = await api.functions('create-mercadopago-preference', { order_number: result.order_number, mode: 'test' });
      const checkoutUrl = preference.sandbox_init_point || preference.init_point;
      if (!checkoutUrl) throw new Error('Mercado Pago no devolvió el enlace de pago.');
      sessionStorage.removeItem('sportime.checkout.token');
      location.assign(checkoutUrl);
      return;
    }
    sessionStorage.removeItem('sportime.checkout.token');
    if (api.user?.id !== buyerId) return;
    state.cart = [];
    updateCartCount();
    const receipt = { id: result.id, order_number: result.order_number, status: 'pending', total: result.total,
      subtotal: result.subtotal, discount_amount: result.discount, coupon_code: result.coupon_code,
      payment_method: payment, order_items: previewItems, delivery_data: { delivery,
        address: delivery === 'shipping' ? String(data.get('shipping_address') || '').trim() : '',
        notes: String(data.get('notes') || '').trim() } };
    state.recentPurchase = { buyerId, receipt, fresh: true };
    if (location.hash === checkoutHash) {
      const route = receiptPath(receipt.id) || '#pedido';
      history.replaceState(history.state, '', route);
      renderRoute();
    } else {
      toast(`Pedido #${receipt.order_number} registrado. Podés verlo en Mis compras.`, 'success');
    }
    void loadCatalog(false).catch(() => {});
  } catch (error) { form._message.textContent = friendlyError(error); toast(friendlyError(error), 'error'); }
  finally {
    state.checkoutSubmitting = false;
    if (submit?.isConnected) submit.disabled = false;
    loading(false);
  }
}

function focusReceiptHeading() {
  requestAnimationFrame(() => {
    const heading = $('#purchase-heading');
    const header = $('.site-header');
    if (!heading || !location.hash.startsWith('#pedido')) return;
    heading.focus({ preventScroll: true });
    const offset = header && ['sticky','fixed'].includes(getComputedStyle(header).position) ? header.getBoundingClientRect().height : 0;
    window.scrollTo({ top: Math.max(0, window.scrollY + (heading.closest('.receipt-head') || heading).getBoundingClientRect().top - offset - 12), left: 0, behavior: 'instant' });
  });
}

function receiptValue(label, value) {
  return node('div', { class: 'receipt-fact' }, [node('dt', { text: label }), node('dd', { text: value })]);
}

function receiptLine(label, value) {
  return node('div', { class: 'summary-line' }, [node('span', { text: label }), node('strong', { text: value })]);
}

function renderReceipt(order, isFresh) {
  const delivery = order.delivery_data || {};
  const shipment = delivery.delivery === 'shipping';
  const closed = ['cancelled','delivered'].includes(order.status);
  const transfer = order.payment_method === 'transfer' && !closed && order.status === 'pending' && (isFresh || !isStaff()) &&
    delivery.requested_payment !== 'mercado_pago_test' && (state.settings.transfer_alias || state.settings.transfer_cbu);
  const subtitle = isFresh ? 'Tu pedido quedó registrado. Acá podés consultar los datos y el estado.' : (order.created_at ? formatDate(order.created_at) : '');
  replace($('#app'), node('section', { class: 'section receipt-section', 'aria-labelledby': 'purchase-heading' }, [
    node('div', { class: 'panel receipt-panel' }, [
      node('header', { class: 'receipt-head' }, [
        node('span', { class: 'eyebrow', text: isFresh ? 'PEDIDO REGISTRADO' : 'MIS COMPRAS' }),
        node('h1', { id: 'purchase-heading', tabindex: '-1', text: `Pedido #${order.order_number}` }),
        subtitle && node('p', { class: 'meta', text: subtitle }),
        node('span', { class: `status ${order.status || 'pending'}`, text: orderStatus(order.status) })
      ]),
      node('dl', { class: 'receipt-facts' }, [
        receiptValue('Pago elegido', orderPaymentLabel(order)),
        receiptValue('Entrega', shipment ? 'Envío a domicilio' : delivery.delivery === 'pickup' ? 'Retiro en el local' : 'No informada'),
        shipment && (delivery.address || order.shipping_address) && receiptValue('Dirección de entrega', delivery.address || order.shipping_address),
        (delivery.notes || order.notes) && receiptValue('Indicaciones', delivery.notes || order.notes)
      ]),
      node('h2', { text: 'Productos' }),
      ...(order.order_items?.length ? order.order_items.map(item => node('div', { class: 'summary-line receipt-item' }, [
        node('span', {}, [node('b', { text: item.product_name }), node('small', { class: 'meta', text: [`Cantidad: ${item.quantity}`, item.variant_name].filter(Boolean).join(' · ') })]),
        item.line_total != null && node('strong', { text: money(item.line_total) })
      ])) : [node('p', { class: 'meta', text: 'No hay productos para mostrar en este pedido.' })]),
      order.subtotal != null && Number(order.discount_amount) > 0 && receiptLine('Subtotal', money(order.subtotal)),
      Number(order.discount_amount) > 0 && receiptLine(order.coupon_code ? `Descuento · ${order.coupon_code}` : 'Descuento', `−${money(order.discount_amount)}`),
      node('div', { class: 'summary-line summary-total' }, [node('span', { text: shipment ? 'Total del pedido' : 'Total' }), node('strong', { text: money(order.total) })]),
      shipment && node('p', { class: 'meta', text: 'El costo del envío se coordina antes del despacho.' }),
      transfer && node('aside', { class: 'notice receipt-transfer' }, [
        node('h3', { text: 'Datos para transferir' }),
        node('p', { text: [state.settings.transfer_holder && `Titular: ${state.settings.transfer_holder}`,
          state.settings.transfer_alias && `Alias: ${state.settings.transfer_alias}`,
          state.settings.transfer_cbu && `CBU/CVU: ${state.settings.transfer_cbu}`].filter(Boolean).join(' · ') }),
        node('p', { class: 'meta', text: 'Indicá el número de pedido al enviar el comprobante.' })
      ]),
      node('div', { class: 'button-row receipt-links' }, [
        node('a', { class: 'button primary', href: '#cuenta', text: 'Mis compras' }),
        node('a', { class: 'button secondary', href: '#catalogo', text: 'Seguir comprando' })
      ])
    ])
  ]));
}

async function renderPurchasePage() {
  const hash = location.hash;
  const request = ++state.receiptRequest;
  const id = new URLSearchParams(hash.split('?')[1] || '').get('id');
  const buyerId = api.user?.id;
  const recent = buyerId && state.recentPurchase?.buyerId === buyerId && (state.recentPurchase.receipt.id === id || (!id && state.recentPurchase.fresh)) ? state.recentPurchase : null;
  const active = () => location.hash === hash && api.user?.id === buyerId && state.receiptRequest === request;
  const message = (title, description, link) => {
    replace($('#app'), node('section', { class: 'section receipt-section' }, node('div', { class: 'panel receipt-panel' }, [
      node('h1', { id: 'purchase-heading', tabindex: '-1', text: title }), node('p', { text: description }), link
    ])));
    focusReceiptHeading();
  };
  const purchases = () => node('a', { class: 'button secondary', href: '#cuenta', text: 'Mis compras' });
  if (!buyerId || !state.profile) return message('Detalle del pedido', 'Iniciá sesión con la cuenta con la que hiciste la compra.',
    node('button', { class: 'button primary', type: 'button', text: 'Iniciar sesión', onclick: () => openAccount('login') }));
  const isFresh = !!recent?.fresh;
  if (recent) { renderReceipt(recent.receipt, isFresh); focusReceiptHeading(); }
  else if (!receiptPath(id)) return message('Pedido no disponible', 'Buscá el pedido en tu cuenta.', purchases());
  else message('Detalle del pedido', 'Cargando tu pedido…', purchases());
  if (!receiptPath(id)) return;
  try {
    const rows = await api.rest('orders', { query: { select: 'id,order_number,created_at,status,subtotal,discount_amount,coupon_code,total,payment_method,delivery_data,order_items(quantity,product_name,variant_name,line_total)', id: `eq.${id}`, user_id: `eq.${buyerId}`, limit: '1' } });
    if (!active()) return;
    const order = rows[0];
    if (!order) {
      if (!recent) message('Pedido no disponible', 'No encontramos este pedido en tu cuenta.', purchases());
      return;
    }
    const focus = !recent || document.activeElement?.id === 'purchase-heading';
    renderReceipt(order, isFresh);
    if (focus) focusReceiptHeading();
    if (recent) state.recentPurchase = { buyerId, receipt: order, fresh: false };
  } catch {
    if (active() && !recent) message('No pudimos cargar el pedido', 'Volvé a intentar desde Mis compras.', purchases());
  }
}

function setAdminMenu(open) {
  state.adminMenuOpen = Boolean(open);
  document.body.classList.toggle('admin-menu-open', state.adminMenuOpen);
  document.querySelector('.admin-nav')?.classList.toggle('open', state.adminMenuOpen);
  document.querySelector('.admin-backdrop')?.classList.toggle('show', state.adminMenuOpen);
  document.querySelector('.admin-menu-button')?.setAttribute('aria-expanded', String(state.adminMenuOpen));
}
function adminNav() {
  const tabs = [['dashboard','Resumen'],['products','Productos web'],['orders','Pedidos'],['withdrawals','Arrepentimientos'],['customers','Clientes'],['settings','Tienda'],['coupons','Cupones']];
  return node('nav', { class: `admin-nav ${state.adminMenuOpen ? 'open' : ''}`, 'aria-label': 'Administración', id: 'admin-navigation' }, [
    node('div', { class: 'admin-nav-head' }, [node('h2', { text: 'ADMINISTRACIÓN' }), node('button', { class: 'admin-nav-close', type: 'button', 'aria-label': 'Cerrar menú', text: '×', onclick: () => setAdminMenu(false) })]),
    ...tabs.map(([id,label]) => node('button', { class: state.adminTab === id ? 'active' : '', type: 'button', text: label, onclick: () => { state.adminTab = id; state.adminMenuOpen = false; document.body.classList.remove('admin-menu-open'); renderAdmin(); } }))
  ]);
}

async function renderAdmin() {
  if (!api.user || !state.profile) { openAccount('login'); location.hash = '#inicio'; return; }
  if (!isStaff()) { location.hash = '#cuenta'; toast('Tu cuenta no tiene permisos administrativos.', 'error'); return; }
  const root = $('#app');
  const content = node('section', { class: 'admin-main' }, node('div', { class: 'notice', text: 'Cargando administración…' }));
  const mobileBar = node('div', { class: 'admin-mobile-bar' }, [
    node('button', { class: 'admin-menu-button', type: 'button', 'aria-controls': 'admin-navigation', 'aria-expanded': String(state.adminMenuOpen), onclick: () => setAdminMenu(!state.adminMenuOpen) }, [node('span', { 'aria-hidden': 'true', text: '☰' }), node('span', { text: 'MENÚ DE ADMINISTRACIÓN' })]),
    node('b', { text: ({dashboard:'Resumen',products:'Productos',orders:'Pedidos',withdrawals:'Arrepentimientos',customers:'Clientes',settings:'Tienda',coupons:'Cupones'})[state.adminTab] || 'Administración' })
  ]);
  const backdrop = node('button', { class: `admin-backdrop ${state.adminMenuOpen ? 'show' : ''}`, type: 'button', 'aria-label': 'Cerrar menú', onclick: () => setAdminMenu(false) });
  const editorRoot = state.adminTab === 'products' && isOwner()
    ? node('section', { class: 'panel sportime-embedded-editor', 'aria-label': 'Nueva carga de productos web' }, [
        node('h2', { text: 'Nueva carga de productos web' }),
        node('p', { class: 'meta', text: 'Cargá los datos, precios, variantes y fotos del producto. Guardar cambios no lo publica ni modifica el stock del local.' }),
        node('div', { id: 'sportime-embedded-draft' }, node('p', { role: 'status', text: 'Cargando editor…' }))
      ]) : null;
  const adminContent = editorRoot ? node('section',{class:'admin-main'},editorRoot) : content;
  replace(root, mobileBar, node('div', { class: 'admin-layout' }, [adminNav(), backdrop, adminContent]));
  if(state.adminTab === 'products'){
    if(editorRoot) void mountSportimeAdminDraft(editorRoot.querySelector('#sportime-embedded-draft'), api);
    else replace(content,node('p',{class:'notice',text:'La carga de productos web está disponible para la cuenta administradora.'}));
    return;
  }
  try {
    if (state.adminTab === 'dashboard') await adminDashboard(content);
    if (state.adminTab === 'orders') await adminOrders(content);
    if (state.adminTab === 'withdrawals') await adminWithdrawals(content);
    if (state.adminTab === 'customers') await adminCustomers(content);
    if (state.adminTab === 'settings') await adminSettings(content);
    if (state.adminTab === 'coupons') await adminCoupons(content);
  } catch (error) { replace(content, node('div', { class: 'notice danger', text: friendlyError(error) })); }
}

async function adminWithdrawals(root) {
  const requests = await api.rest('withdrawal_requests', { query: { select: '*', order: 'created_at.desc', limit: '500' } });
  const labels = { received: 'Recibido', in_review: 'En revisión', resolved: 'Resuelto', rejected: 'Rechazado' };
  const table = node('table', { class: 'data-table' }, [node('thead', {}, node('tr', {}, ['Gestión','Pedido','Cliente','Solicitud','Estado','Fecha'].map(text => node('th', { text }))))]);
  table.append(node('tbody', {}, requests.map(request => {
    const select = node('select', { onchange: async event => {
      loading(true, 'Actualizando solicitud…');
      try { await api.rpc('admin_set_sportime_withdrawal_status', { p_request_id: request.id, p_status: event.target.value }); toast('Solicitud actualizada.', 'success'); await adminWithdrawals(root); }
      catch (error) { toast(friendlyError(error), 'error'); }
      finally { loading(false); }
    } }, Object.entries(labels).map(([value,label]) => node('option', { value, selected: request.status === value, text: label })));
    return node('tr', {}, [node('td', {}, node('b', { text: `#${request.request_number}` })), node('td', { text: request.order_number ? `#${request.order_number}` : '-' }), node('td', {}, [node('b', { text: request.full_name }), node('div', { class: 'meta', text: `${request.email} · ${request.phone || ''}` })]), node('td', { text: request.reason }), node('td', {}, select), node('td', { text: formatDate(request.created_at) })]);
  })));
  replace(root, adminTitle('Botón de arrepentimiento', 'Solicitudes registradas desde la tienda, incluso sin cuenta.'), node('div', { class: 'panel table-wrap' }, requests.length ? table : node('div', { class: 'empty-state', text: 'No hay solicitudes registradas.' })));
}

function adminTitle(title, subtitle = '') { return node('div', { class: 'section-head' }, node('div', {}, [node('h1', { text: title }), subtitle && node('p', { text: subtitle })])); }

async function adminDashboard(root) {
  const [products, orders, profiles] = await Promise.all([
    loadCatalog(true),
    api.rest('orders', { query: { select: 'id,total,status,created_at', order: 'created_at.desc', limit: '250' } }),
    api.rest('profiles', { query: { select: 'id,role', limit: '1000' } })
  ]);
  state.adminOrders = orders; state.adminProfiles = profiles;
  const sales = orders.filter(order => order.status !== 'cancelled').reduce((sum, order) => sum + Number(order.total || 0), 0);
  replace(root, adminTitle('Resumen', 'Vista central vinculada con Supabase y el sistema de gestión.'), node('div', { class: 'kpis' }, [
    ['Productos',products.length],['Publicados',products.filter(item => item.published).length],['Pedidos',orders.length],['Ventas',money(sales)]
  ].map(([label,value]) => node('div', { class: 'kpi' }, [node('b', { text: value }), node('span', { text: label })]))),
  node('div', { class: 'panel' }, [node('h2', { text: 'Reglas de sincronización' }), node('p', { text: 'SKU, nombre base, marca, categoría, talles, precios y stock se modifican únicamente desde el programa de PC. Esta administración controla publicación, descripción, imágenes y presentación web.' })]));
}

async function adminProducts(root,refresh=true,searchText='') {
  if(refresh)await loadCatalog(true);
  if (!state.selectedAdminProduct || !state.adminProducts.some(item => item.id === state.selectedAdminProduct)) state.selectedAdminProduct = state.adminProducts[0]?.id || null;
  const selected = state.adminProducts.find(item => item.id === state.selectedAdminProduct);
  const published = state.adminProducts.filter(product => product.published).length;
  const list = node('div', { class: 'panel admin-list' }, state.adminProducts.map(product => node('button', { type: 'button', class: product.id === state.selectedAdminProduct ? 'active' : '', dataset: { adminSearch: normalized([product.name,product.model,product.sku,product.brand,product.category].join(' ')) }, onclick: () => { state.selectedAdminProduct = product.id; adminProducts(root,false,search.value); } }, [
    node('div', { class: 'admin-product-line' }, [node('b', { text: product.name }), node('span', { class: `publication-state ${product.published ? 'published' : ''}`, text: product.published ? 'PUBLICADO' : 'NO PUBLICADO' })]),
    node('div', { class: 'meta', text: `Modelo ${product.model} · ${money(productPrice(product))} · ${totalStock(product)} u.` })
  ])));
  const search = node('input', { type: 'search', inputmode: 'search', enterkeyhint: 'search', placeholder: 'Buscar por nombre, modelo, marca o categoría', value:searchText, oninput: event => applySearch(event.target.value) });
  function applySearch(value) {
    const query=normalized(value);
    list.querySelectorAll('[data-admin-search]').forEach(button=>button.hidden=Boolean(query&&!button.dataset.adminSearch.includes(query)));
  }
  applySearch(searchText);
  const scanButton = node('button', { class: 'button barcode-button', type: 'button', onclick: () => openBarcodeScanner(root) }, [node('span', { 'aria-hidden': 'true', text: '▤' }), node('span', { text: 'ESCANEAR CÓDIGO' })]);
  replace(root, adminTitle('Productos web', `${published} publicados de ${state.adminProducts.length}. Podés revisar la presentación de los artículos antes de publicarlos.`), node('div', { class: 'admin-products-toolbar' }, [search, scanButton]), node('div', { class: 'admin-product-grid' }, [list, selected ? productEditor(selected, root) : node('div', { class: 'empty-state', text: 'No hay productos sincronizados.' })]));
}

function findProductByBarcode(value) {
  const code = String(value || '').trim();
  if (!code) return null;
  return state.adminProducts.find(product => product.sku === code || product.variants.some(variant => variant.barcode === code));
}

function openBarcodeScanner(root) {
  let stream = null;
  let scanning = true;
  let detector = null;
  const status = node('p', { class: 'scanner-status', text: 'Preparando cámara…' });
  const video = node('video', { class: 'barcode-video', autoplay: true, muted: true, playsinline: true });
  const manual = node('input', { type: 'text', inputmode: 'numeric', autocomplete: 'off', placeholder: 'Escribí o pegá el código' });
  const stop = () => { scanning = false; stream?.getTracks().forEach(track => track.stop()); video.srcObject = null; };
  const selectCode = code => {
    const product = findProductByBarcode(code);
    if (!product) { status.className = 'scanner-status error'; status.textContent = `No se encontró el código ${code}.`; return false; }
    stop(); state.selectedAdminProduct = product.id; dialog.close(); adminProducts(root,false); toast(`${product.name} encontrado.`, 'success'); return true;
  };
  const dialog = node('dialog', { class: 'barcode-dialog', onclose: stop }, node('div', { class: 'barcode-card' }, [
    node('div', { class: 'scanner-head' }, [node('div', {}, [node('h2', { text: 'Escanear código de barras' }), node('p', { text: 'Apuntá la cámara al código del producto.' })]), node('button', { class: 'scanner-close', type: 'button', 'aria-label': 'Cerrar', onclick: () => dialog.close(), text: '×' })]),
    node('div', { class: 'scanner-viewport' }, [video, node('div', { class: 'scanner-frame', 'aria-hidden': 'true' }), node('div', { class: 'scanner-line', 'aria-hidden': 'true' })]),
    status,
    node('form', { class: 'scanner-manual', onsubmit: event => { event.preventDefault(); selectCode(manual.value); } }, [manual, node('button', { class: 'button secondary', type: 'submit', text: 'BUSCAR CÓDIGO' })])
  ]));
  document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  dialog.showModal();
  (async () => {
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('camera-unavailable');
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      video.srcObject = stream; await video.play();
      if (!('BarcodeDetector' in window)) { status.textContent = 'Este navegador no permite lectura automática. Podés escribir el código debajo.'; return; }
      const supported = await BarcodeDetector.getSupportedFormats();
      const wanted = ['ean_13','ean_8','upc_a','upc_e','code_128'].filter(format => supported.includes(format));
      detector = new BarcodeDetector(wanted.length ? { formats: wanted } : undefined);
      status.textContent = 'Cámara lista. Mantené el código dentro del recuadro.';
      const detect = async () => {
        if (!scanning || dialog.open === false) return;
        try {
          const codes = await detector.detect(video);
          if (codes[0]?.rawValue && selectCode(codes[0].rawValue)) return;
        } catch { /* continúa intentando mientras la cámara esté abierta */ }
        if (scanning) setTimeout(detect, 180);
      };
      detect();
    } catch {
      status.className = 'scanner-status error';
      status.textContent = 'No se pudo abrir la cámara. Revisá el permiso del navegador o ingresá el código manualmente.';
    }
  })();
}

function productEditor(product, root) {
  const message = node('div', { class: 'form-error', role: 'alert' });
  const form = node('form', { class: 'form', onsubmit: async event => {
    event.preventDefault(); const data = new FormData(event.currentTarget); loading(true, 'Guardando producto web…');
    try {
      const body = { product_id: product.id, web_title: data.get('web_title'), slug: data.get('slug'), description: data.get('description'), short_description: data.get('short_description'), is_published: data.get('published') === 'on', featured: data.get('featured') === 'on', new_product: data.get('new_product') === 'on', hot: data.get('hot') === 'on', size_guide_url: data.get('size_guide_url') || null, video_url: data.get('video_url') || null, seo_title: data.get('seo_title') || null, seo_description: data.get('seo_description') || null };
      await api.rest('product_web_details', { method: 'POST', query: { on_conflict: 'product_id' }, body, prefer: 'resolution=merge-duplicates,return=representation' });
      await Promise.all([loadCatalog(true), loadCatalog(false)]); message.className = 'form-success'; message.textContent = 'Producto web actualizado.'; renderCategories(); toast('Cambios publicados.', 'success');
    } catch (error) { message.textContent = friendlyError(error); }
    finally { loading(false); }
  } }, [
    node('div', { class: 'notice' }, [node('b', { text: 'Datos sincronizados' }), node('p', { text: `${product.baseName} · Modelo ${product.model} · ${product.brand} · ${product.category} · Stock ${totalStock(product)}` })]),
    node('div', { class: 'notice' }, [
      node('b',{text:'Precios de referencia (solo lectura)'}),
      node('p',{text:'Lista '+money(product.listPrice)+' · Transferencia '+money(product.transferPrice)+' · Efectivo '+money(product.cashPrice)}),
      node('p',{text:'Editá los precios desde Gestión. Guardar esta ficha no modifica los precios.'})
    ]),
    labeledInput('Título para la web', { name: 'web_title', value: product.name, maxlength: '160', required: true }),
    labeledInput('URL amigable (ejemplo: remera-deportiva-negra)', { name: 'slug', value: product.slug, maxlength: '180', pattern: '[a-z0-9-]+' }),
    node('label', { class: 'field' }, [node('span', { text: 'Descripción corta' }), node('textarea', { name: 'short_description', rows: '2', maxlength: '320', text: product.shortDescription })]),
    node('label', { class: 'field' }, [node('span', { text: 'Descripción completa' }), node('textarea', { name: 'description', rows: '8', maxlength: '8000', text: product.description })]),
    node('div', { class: 'choice-list' }, [
      node('label', { class: 'choice' }, [node('input', { type: 'checkbox', name: 'published', checked: product.published }), node('b', { text: 'Publicado en la tienda' })]),
      node('label', { class: 'choice' }, [node('input', { type: 'checkbox', name: 'featured', checked: product.featured }), node('span', { text: 'Destacado' })]),
      node('label', { class: 'choice' }, [node('input', { type: 'checkbox', name: 'new_product', checked: product.isNew }), node('span', { text: 'Nuevo' })]),
      node('label', { class: 'choice' }, [node('input', { type: 'checkbox', name: 'hot', checked: product.hot }), node('span', { text: 'Hot Sale' })])
    ]),
    labeledInput('Guía de talles (URL HTTPS)', { name: 'size_guide_url', type: 'url', value: product.sizeGuide, maxlength: '500' }),
    labeledInput('Video (URL HTTPS)', { name: 'video_url', type: 'url', value: product.video, maxlength: '500' }),
    labeledInput('Título SEO', { name: 'seo_title', value: product.seoTitle, maxlength: '70' }),
    node('label', { class: 'field' }, [node('span', { text: 'Descripción SEO' }), node('textarea', { name: 'seo_description', rows: '2', maxlength: '170', text: product.seoDescription })]),
    message, node('button', { class: 'button primary', type: 'submit', text: 'GUARDAR PRESENTACIÓN WEB' })
  ]);
  const processFiles=async files=>{
    const selected=[...files].slice(0,Math.max(0,8-product.images.length));
    if(!selected.length)return toast('El producto ya tiene el máximo de 8 imágenes.','error');
    loading(true,selected.length>1?`Subiendo ${selected.length} imágenes…`:'Preparando y subiendo imagen…');
    try{
      for(const file of selected)await uploadProductImage(product,file);
      await Promise.all([loadCatalog(true),loadCatalog(false)]);
      toast(selected.length>1?`${selected.length} imágenes guardadas.`:'Imagen guardada.','success');
      await adminProducts(root,false);
    }catch(error){toast(friendlyError(error),'error')}
    finally{loading(false);cameraInput.value='';galleryInput.value=''}
  };
  const galleryInput=node('input',{class:'image-source-input',type:'file',accept:CONFIG.allowedImageTypes.join(','),multiple:true,onchange:event=>processFiles(event.target.files)});
  const cameraInput=node('input',{class:'image-source-input',type:'file',accept:'image/jpeg,image/png,image/webp',capture:'environment',onchange:event=>processFiles(event.target.files)});
  const imageActions=node('div',{class:'image-upload-actions'},[
    node('button',{class:'button camera-button',type:'button',onclick:()=>cameraInput.click()},[node('span',{'aria-hidden':'true',text:'📷'}),node('span',{text:'TOMAR FOTO'})]),
    node('button',{class:'button secondary',type:'button',onclick:()=>galleryInput.click()},[node('span',{'aria-hidden':'true',text:'▧'}),node('span',{text:'ELEGIR IMÁGENES'})]),
    cameraInput,galleryInput
  ]);
  return node('div', {}, [node('div', { class: 'panel' }, [node('h2', { text: product.name }), form]), node('div', { class: 'panel' }, [node('h2', { text: `Imágenes (${product.images.length}/8)` }), node('p', { class: 'helper-text', text: 'Desde el celular podés tomar la foto en el momento con la cámara trasera o elegir imágenes de la galería. Se guardan en Supabase y la primera queda como portada. JPG, PNG o WebP, máximo 8 MB cada una.' }), imageActions, node('div', { class: 'image-admin-grid' }, product.images.map(image => node('div', { class: 'image-admin' }, [node('img', { src: image.url, alt: image.alt || '' }), node('button', { class: 'button danger', type: 'button', text: 'ELIMINAR', onclick: () => deleteProductImage(product, image, root) })])))])]);
}

async function optimizeProductImage(file) {
  if (!file || !file.type.startsWith('image/')) throw new Error('El archivo elegido no es una imagen.');
  const maxSide = 1800;
  const sourceUrl = URL.createObjectURL(file);
  try {
    const image = await new Promise((resolve, reject) => { const item = new Image(); item.onload = () => resolve(item); item.onerror = () => reject(new Error('No se pudo leer la foto. Probá tomarla nuevamente.')); item.src = sourceUrl; });
    const scale = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale)); canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    canvas.getContext('2d', { alpha: false }).drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', .84));
    if (!blob) throw new Error('No se pudo preparar la foto.');
    return new File([blob], `${file.name.replace(/\.[^.]+$/, '') || 'producto'}.jpg`, { type: 'image/jpeg', lastModified: Date.now() });
  } finally { URL.revokeObjectURL(sourceUrl); }
}

async function uploadProductImage(product, file) {
  if (!file) return;
  const currentProduct=state.adminProducts.find(item=>item.id===product.id)||product;
  if (currentProduct.images.length >= 8) throw new Error('El máximo es de 8 imágenes por producto.');
  const prepared = await optimizeProductImage(file);
  if (prepared.size > CONFIG.maxUploadBytes) throw new Error('La foto sigue siendo demasiado pesada después de optimizarla.');
    const extension = 'jpg';
    const path = `products/${product.id}/${crypto.randomUUID()}.${extension}`;
    await api.upload('sportime-products', path, prepared);
    const publicUrl = api.publicObjectUrl('sportime-products', path);
    const created = await api.rest('product_images', { method: 'POST', body: { product_id: product.id, storage_path: path, public_url: publicUrl, alt_text: product.name, is_primary: currentProduct.images.length === 0, sort_order: currentProduct.images.length }, prefer: 'return=representation' });
    currentProduct.images.push({ id: created[0]?.id, url: publicUrl, path, alt: product.name, primary: currentProduct.images.length === 0, sort: currentProduct.images.length });
}

async function deleteProductImage(product, image, root) {
  if (!await confirmAction('Eliminar imagen', 'La imagen se quitará de la tienda y del almacenamiento.')) return;
  loading(true, 'Eliminando imagen…');
  try {
    await api.rest('product_images', { method: 'DELETE', query: { id: `eq.${image.id}` } });
    if (image.path) await api.removeStorageObjects('sportime-products', [image.path]);
    await Promise.all([loadCatalog(true), loadCatalog(false)]); toast('Imagen eliminada.', 'success'); await adminProducts(root,false);
  } catch (error) { toast(friendlyError(error), 'error'); }
  finally { loading(false); }
}

async function adminOrders(root) {
  state.adminOrders = await api.rest('orders', { query: { select: '*,order_items(*)', order: 'created_at.desc', limit: '500' } });
  const table = node('table', { class: 'data-table' }, [node('thead', {}, node('tr', {}, ['Pedido','Cliente','Total','Pago','Estado','Fecha'].map(text => node('th', { text }))))]);
  const body = node('tbody');
  state.adminOrders.forEach(order => {
    const select = node('select', { 'aria-label': `Estado del pedido ${order.order_number}`, onchange: async event => {
      const next = event.target.value; loading(true, 'Actualizando pedido…');
      try { await api.rpc('admin_set_sportime_order_status_v2', { p_order_id: order.id, p_status: next }); toast('Estado actualizado.', 'success'); await adminOrders(root); }
      catch (error) { toast(friendlyError(error), 'error'); await adminOrders(root); }
      finally { loading(false); }
    } }, ['pending','confirmed','preparing','shipped','delivered','cancelled'].map(value => node('option', { value, selected: order.status === value, text: orderStatus(value) })));
    body.append(node('tr', {}, [node('td', {}, [node('b', { text: `#${order.order_number}` }), node('div', { class: 'meta', text: `${order.order_items?.length || 0} líneas` }), node('button', { class:'button secondary', type:'button', text:'VER RESUMEN', onclick:()=>openOrderSummary(order) })]), node('td', {}, [node('b', { text: order.customer_name }), node('div', { class: 'meta', text: order.customer_email || '' })]), node('td', { text: money(order.total) }), node('td', { text: orderPaymentLabel(order) }), node('td', {}, select), node('td', { text: formatDate(order.created_at) })]));
  });
  table.append(body);
  replace(root, adminTitle('Pedidos', 'Los cambios de estado y reintegros de stock se validan en Supabase.'), node('div', { class: 'panel table-wrap' }, state.adminOrders.length ? table : node('div', { class: 'empty-state', text: 'Todavía no hay pedidos.' })));
}

function openOrderSummary(order){
  const delivery=order.delivery_data||{};
  const dialog=node('dialog',{class:'modal'},node('div',{class:'modal-card'},[
    node('button',{class:'close-button',type:'button',text:'×',onclick:()=>dialog.close()}),
    node('h2',{text:`Pedido #${order.order_number}`}),
    node('div',{class:'order-detail-grid'},[
      node('div',{class:'order-detail-block'},[node('h3',{text:'Cliente'}),node('p',{text:order.customer_name||'-'}),node('p',{class:'meta',text:[order.customer_email,order.customer_phone].filter(Boolean).join(' · ')||'-'})]),
      node('div',{class:'order-detail-block'},[node('h3',{text:'Entrega'}),node('p',{text:delivery.delivery==='shipping'?'Envío a domicilio':'Retiro en local'}),node('p',{class:'meta',text:delivery.address||order.shipping_address||'Sin dirección informada'}),node('p',{class:'meta',text:delivery.notes||order.notes||''})]),
      node('div',{class:'order-detail-block full'},[node('h3',{text:'Productos'}),...(order.order_items||[]).map(item=>node('div',{class:'summary-line'},[node('span',{text:`${item.quantity} × ${item.product_name} · ${item.variant_name||''}`}),node('b',{text:money(item.line_total)})])),node('div',{class:'summary-total'},[node('span',{text:'Total'}),node('b',{text:money(order.total)})])])
    ])
  ]));
  dialog.addEventListener('close',()=>dialog.remove());document.body.append(dialog);dialog.showModal();
}

async function adminCustomers(root) {
  state.adminProfiles = await api.rest('profiles', { query: { select: 'id,email,full_name,phone,dni,birth_date,address,role,created_at', order: 'created_at.desc', limit: '1000' } });
  const table = node('table', { class: 'data-table' }, [node('thead', {}, node('tr', {}, ['Cliente','Contacto','DNI','Dirección','Rol'].map(text => node('th', { text }))))]);
  table.append(node('tbody', {}, state.adminProfiles.map(profile => node('tr', {}, [node('td', {}, [node('b', { text: profile.full_name || '-' }), node('div', { class: 'meta', text: profile.email || '' })]), node('td', { text: profile.phone || '-' }), node('td', { text: profile.dni || '-' }), node('td', { text: profile.address || '-' }), node('td', {}, node('span', { class: 'status', text: profile.role }))]))));
  replace(root, adminTitle('Clientes', 'Datos protegidos: solo visibles para personal autorizado.'), node('div', { class: 'panel table-wrap' }, table));
}

async function adminSettings(root) {
  if (!isOwner()) return replace(root, adminTitle('Tienda'), node('div', { class: 'notice warning', text: 'Solo el administrador principal puede modificar la configuración comercial.' }));
  const settings = await api.rpc('get_sportime_admin_settings');
  const message = node('div', { class: 'form-error', role: 'alert' });
  const form = node('form', { class: 'form', onsubmit: async event => {
    event.preventDefault(); const data = Object.fromEntries(new FormData(event.currentTarget)); loading(true, 'Guardando configuración…');
    try { await api.rpc('set_sportime_storefront_settings', { p_settings: data }); await loadSettings(); message.className = 'form-success'; message.textContent = 'Configuración guardada.'; toast('Tienda actualizada.', 'success'); }
    catch (error) { message.textContent = friendlyError(error); }
    finally { loading(false); }
  } }, node('div', { class: 'form-grid' }, [
    labeledInput('Nombre de la tienda', { name: 'store_name', value: settings.store_name || 'SPORTIME', maxlength: '80', required: true }),
    labeledInput('Razón social / titular', { name: 'business_name', value: settings.business_name || '', maxlength: '160' }),
    labeledInput('CUIT', { name: 'cuit', value: settings.cuit || '', maxlength: '13', pattern: '[0-9-]*' }),
    labeledInput('WhatsApp con código de país', { name: 'whatsapp', value: settings.whatsapp || '', maxlength: '24' }),
    labeledInput('Email comercial', { name: 'email', type: 'email', value: settings.email || '', maxlength: '254' }),
    labeledInput('Dirección del local', { name: 'address', value: settings.address || '', maxlength: '240' }),
    labeledInput('Texto superior', { name: 'topbar', value: settings.topbar || '', maxlength: '160', class: 'full' }),
    labeledInput('Etiqueta del banner', { name: 'hero_kicker', value: settings.hero_kicker || '', maxlength: '50' }),
    labeledInput('Título del banner', { name: 'hero_title', value: settings.hero_title || '', maxlength: '100' }),
    labeledInput('Texto del banner', { name: 'hero_text', value: settings.hero_text || '', maxlength: '300', class: 'full' }),
    labeledInput('Botón del banner', { name: 'hero_button', value: settings.hero_button || '', maxlength: '40' }),
    labeledInput('Imagen del banner (HTTPS)', { name: 'hero_image', type: 'url', value: settings.hero_image || '', maxlength: '500' }),
    labeledInput('Titular de transferencia', { name: 'transfer_holder', value: settings.transfer_holder || '', maxlength: '120' }),
    labeledInput('Alias', { name: 'transfer_alias', value: settings.transfer_alias || '', maxlength: '80' }),
    labeledInput('CBU/CVU', { name: 'transfer_cbu', value: settings.transfer_cbu || '', maxlength: '30' }),
    labeledInput('Horas de reserva en efectivo', { name: 'cash_reservation_hours', type: 'number', min: '1', max: '168', value: settings.cash_reservation_hours || 48 }),
    node('label', { class: 'field full' }, [node('span', { text: 'Política de envíos' }), node('textarea', { name: 'shipping_policy', rows: '5', maxlength: '5000', text: settings.shipping_policy || '' })]),
    node('label', { class: 'field full' }, [node('span', { text: 'Política de cambios y devoluciones' }), node('textarea', { name: 'returns_policy', rows: '5', maxlength: '5000', text: settings.returns_policy || '' })]),
    node('label', { class: 'field full' }, [node('span', { text: 'Política de privacidad' }), node('textarea', { name: 'privacy_policy', rows: '7', maxlength: '5000', text: settings.privacy_policy || '' })]),
    node('label', { class: 'field full' }, [node('span', { text: 'Términos de compra' }), node('textarea', { name: 'terms_policy', rows: '7', maxlength: '5000', text: settings.terms_policy || '' })])
  ]));
  form.append(message, node('button', { class: 'button primary', type: 'submit', text: 'GUARDAR CONFIGURACIÓN' }));
  const bannerUpload=node('input',{type:'file',accept:CONFIG.allowedImageTypes.join(','),onchange:async event=>{const file=event.target.files?.[0];if(!file)return;if(!CONFIG.allowedImageTypes.includes(file.type)||file.size>CONFIG.maxUploadBytes)return toast('Usá JPG, PNG o WebP de hasta 8 MB.','error');loading(true,'Subiendo banner…');try{const ext=({'image/jpeg':'jpg','image/png':'png','image/webp':'webp'})[file.type],path=`banners/${crypto.randomUUID()}.${ext}`;await api.upload('sportime-products',path,file);form.elements.hero_image.value=api.publicObjectUrl('sportime-products',path);toast('Banner cargado. Presioná Guardar configuración.','success')}catch(error){toast(friendlyError(error),'error')}finally{loading(false)}}});
  const bannerPanel=node('div',{class:'panel'},[node('h2',{text:'Banner principal'}),node('p',{class:'helper-text',text:'Subí una imagen horizontal JPG, PNG o WebP. Recomendado: 1920 × 700 px. Se guarda en Supabase y queda aplicada cuando guardás la configuración.'}),bannerUpload,settings.hero_image&&node('img',{class:'banner-preview',src:safeUrl(settings.hero_image),alt:'Banner actual'})]);
  replace(root, adminTitle('Tienda', 'Datos comerciales, medios de pago y presentación de la vidriera.'), bannerPanel, node('div', { class: 'panel' }, form));
}

async function adminCoupons(root) {
  if (!isOwner()) return replace(root, adminTitle('Cupones'), node('div', { class: 'notice warning', text: 'Solo el administrador principal puede gestionar cupones.' }));
  state.coupons = await api.rpc('admin_list_sportime_coupons');
  const addButton = node('button', { class: 'button primary', type: 'button', text: 'NUEVO CUPÓN', onclick: () => editCoupon(null, root) });
  const table = node('table', { class: 'data-table' }, [node('thead', {}, node('tr', {}, ['Código','Tipo','Valor','Mínimo','Vigencia','Uso','Estado',''].map(text => node('th', { text }))))]);
  table.append(node('tbody', {}, state.coupons.map(coupon => node('tr', {}, [node('td', {}, node('b', { text: coupon.code })), node('td', { text: coupon.kind }), node('td', { text: coupon.kind === 'percent' ? `${coupon.value}%` : money(coupon.value) }), node('td', { text: money(coupon.minimum) }), node('td', { text: [coupon.starts_at ? formatDate(coupon.starts_at) : 'Ahora', coupon.ends_at ? formatDate(coupon.ends_at) : 'Sin vencimiento'].join(' → ') }), node('td', { text: `${coupon.used_count || 0}${coupon.usage_limit ? ` / ${coupon.usage_limit}` : ''}` }), node('td', {}, node('span', { class: `status ${coupon.active ? 'delivered' : 'cancelled'}`, text: coupon.active ? 'Activo' : 'Pausado' })), node('td', {}, node('div', { class: 'button-row' }, [node('button', { class: 'button secondary', type: 'button', text: 'Editar', onclick: () => editCoupon(coupon, root) }), node('button', { class: 'button danger', type: 'button', text: 'Eliminar', onclick: () => deleteCoupon(coupon, root) })]))]))));
  replace(root, adminTitle('Cupones', 'Los códigos ya no se exponen en la configuración pública.'), addButton, node('div', { class: 'panel table-wrap' }, state.coupons.length ? table : node('div', { class: 'empty-state', text: 'No hay cupones configurados.' })));
}

function editCoupon(coupon, root) {
  const dialog = $('#account-dialog'), host = $('#account-content'), error = node('div', { class: 'form-error', role: 'alert' });
  const form = node('form', { class: 'form', onsubmit: async event => {
    event.preventDefault(); const data = new FormData(event.currentTarget); loading(true, 'Guardando cupón…');
    try {
      await api.rpc('admin_upsert_sportime_coupon', { p_original_code: coupon?.code || null, p_coupon: { code: String(data.get('code')).toUpperCase(), kind: data.get('kind'), value: Number(data.get('value')), minimum: Number(data.get('minimum')), active: data.get('active') === 'on', usage_limit: data.get('usage_limit') ? Number(data.get('usage_limit')) : null, starts_at: data.get('starts_at') || null, ends_at: data.get('ends_at') || null } });
      dialog.close(); toast('Cupón guardado.', 'success'); await adminCoupons(root);
    } catch (e) { error.textContent = friendlyError(e); }
    finally { loading(false); }
  } }, [
    labeledInput('Código', { name: 'code', value: coupon?.code || '', maxlength: '40', pattern: '[A-Za-z0-9_-]+', required: true }),
    node('label', { class: 'field' }, [node('span', { text: 'Tipo' }), node('select', { name: 'kind' }, [node('option', { value: 'percent', selected: coupon?.kind !== 'amount', text: 'Porcentaje' }), node('option', { value: 'amount', selected: coupon?.kind === 'amount', text: 'Monto fijo' })])]),
    labeledInput('Valor', { name: 'value', type: 'number', min: '0.01', step: '0.01', value: coupon?.value || 10, required: true }),
    labeledInput('Compra mínima', { name: 'minimum', type: 'number', min: '0', step: '0.01', value: coupon?.minimum || 0 }),
    labeledInput('Límite de usos (vacío = ilimitado)', { name: 'usage_limit', type: 'number', min: '1', value: coupon?.usage_limit || '' }),
    labeledInput('Inicio', { name: 'starts_at', type: 'datetime-local', value: coupon?.starts_at ? new Date(coupon.starts_at).toISOString().slice(0,16) : '' }),
    labeledInput('Fin', { name: 'ends_at', type: 'datetime-local', value: coupon?.ends_at ? new Date(coupon.ends_at).toISOString().slice(0,16) : '' }),
    node('label', { class: 'choice' }, [node('input', { name: 'active', type: 'checkbox', checked: coupon?.active !== false }), node('b', { text: 'Cupón activo' })]), error,
    node('button', { class: 'button primary', type: 'submit', text: 'GUARDAR CUPÓN' })
  ]);
  replace(host, authHeader(coupon ? 'Editar cupón' : 'Nuevo cupón'), form); dialog.showModal();
}

async function deleteCoupon(coupon, root) {
  if (!await confirmAction('Eliminar cupón', `Se eliminará el cupón ${coupon.code}.`)) return;
  loading(true, 'Eliminando cupón…');
  try { await api.rpc('admin_delete_sportime_coupon', { p_code: coupon.code }); toast('Cupón eliminado.', 'success'); await adminCoupons(root); }
  catch (error) { toast(friendlyError(error), 'error'); }
  finally { loading(false); }
}

function renderRoute() {
  renderCategories();
  const route = (location.hash || '#inicio').slice(1).split('?')[0] || 'inicio';
  if (!state.loading && !state.cloudError) document.body.className=`route-${route}`;
  syncStoreWhatsApp(route);
  if (state.loading) return renderLoading();
  if (state.cloudError) return renderCloudError();
  if (route === 'inicio' || !route) return renderHome();
  if (route === 'catalogo') return renderCatalog();
  if (route === 'checkout') return renderCheckout();
  if (route === 'cuenta') return renderAccountPage();
  if (route === 'pedido') return renderPurchasePage();
  if (route === 'admin') return renderAdmin();
  if (route === 'arrepentimiento') return renderWithdrawal();
  if (['contacto','envios','cambios','privacidad','terminos'].includes(route)) return renderStaticPage(route);
  location.hash = '#inicio';
}

function bindShell() {
  const searchInput = $('#search-input');
  $('#search-form').addEventListener('submit', event => { event.preventDefault(); applyPublicSearch(searchInput.value); });
  searchInput.addEventListener('input', event => renderSearchSuggestions(event.target.value));
  searchInput.addEventListener('focus', event => renderSearchSuggestions(event.target.value));
  searchInput.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Escape') { if (searchInput.getAttribute('aria-expanded') === 'true') event.preventDefault(); hideSearchSuggestions(); }
    else if (event.key === 'Tab') hideSearchSuggestions();
    else if (moveSearchSuggestion(searchInput, event.key)) event.preventDefault();
  });
  document.querySelectorAll('[data-storefront-category]').forEach(link => link.addEventListener('click', () => {
    state.category = link.dataset.storefrontCategory; state.query = ''; state.catalogLimit = CATALOG_PAGE_SIZE; searchInput.value = '';
    hideSearchSuggestions();
    if (location.hash === '#catalogo') renderRoute();
  }));
  document.addEventListener('click', event => {
    if (!event.target.closest('#search-form')) hideSearchSuggestions();
    const actionTarget = event.target.closest('[data-action]');
    const action = actionTarget?.dataset.action;
    if (action === 'account') openAccount(actionTarget.dataset.accountMode || 'login');
    if (action === 'cart') openCart();
    const close = event.target.closest('[data-close]')?.dataset.close;
    if (close) document.getElementById(close)?.close();
  });
  document.querySelectorAll('dialog').forEach(dialog => dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); }));
  $('#product-dialog').addEventListener('close', () => {
    const url = new URL(location.href);
    if (!url.searchParams.has('producto')) return;
    url.searchParams.delete('producto');
    history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  });
  window.addEventListener('hashchange', () => {
    if (location.hash.split('?')[0] !== '#pedido') window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    renderRoute();
  });
  window.addEventListener('resize', () => { if (innerWidth > 760 && state.adminMenuOpen) setAdminMenu(false); });
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState === 'visible' && Date.now() - state.lastCatalogLoad > CONFIG.catalogRefreshMs) {
      try { await loadCatalog(false); await loadCart(); renderCategories(); if (location.hash.split('?')[0] !== '#pedido') renderRoute(); } catch { /* se conserva el estado visible */ }
    }
  });
  setInterval(async () => {
    if (document.visibilityState !== 'visible') return;
    try { await loadCatalog(false); await loadCart(); renderCategories(); if (location.hash.split('?')[0] !== '#pedido') renderRoute(); } catch { /* aviso de conexión principal */ }
  }, CONFIG.catalogRefreshMs);
}

async function bootstrap() {
  if (location.hash === '#admin?seccion=productos') state.adminTab = 'products';
  let callbackType = null;
  try { callbackType = await api.consumeAuthCallback(); }
  catch (error) { toast(friendlyError(error), 'error'); }
  await initialLoad();
  const sharedProduct = new URLSearchParams(location.search).get('producto');
  if (sharedProduct) {
    const product = state.products.find(item => item.slug === sharedProduct || item.id === sharedProduct);
    if (product) {
      if (location.hash !== '#catalogo') history.replaceState(null, '', `${location.pathname}${location.search}#catalogo`);
      renderRoute();
      openProduct(product.id);
    } else toast('El producto compartido ya no está disponible.', 'error');
  }
  if (callbackType === 'recovery') renderNewPassword();
  else if (callbackType) toast('Correo confirmado. Tu cuenta ya está conectada.', 'success');
}

bindShell();
bootstrap();


async function mountSportimeAdminDraft(root, real) {
  // Scope helpers to this editor; non-admin routes never fetch the draft.
  if (!isOwner() || !real.user || !root) return;
  if (!document.getElementById('sportime-carga-admin-css')) {
    document.head.append(node('link', { id:'sportime-carga-admin-css', rel:'stylesheet', href:'./assets/carga-admin.css?v=1' }));
  }
  try {
    await mountOnlineProducts(root,real,state.products);
  } catch(err) {
    if(!root.isConnected)return;
    replace(root,node('p',{class:'notice danger',role:'alert',text:[401,403].includes(Number(err?.status))?'La carga nueva está habilitada solo para tu cuenta administradora autorizada.':'No pude abrir el formulario. Volvé a intentar.'}),
      node('button',{class:'button secondary',type:'button',text:'Volver a intentar',onclick:()=>void mountSportimeAdminDraft(root,real)}));
  }

/* Admin web independiente. No escribe en el catálogo del local. */


// Prefill only products already offered on the public website. Never copy stock.
function webProductKind(category) {
  const c=normalized(category);
  if(/indument|ropa|remera|buzo|short|calza|camper|pantal|calzado|zapat|medias/.test(c)) return 'clothing';
  return c ? 'goods' : 'unknown';
}
function validVariantLabel(x) {
  const v=String(x??'').trim();
  return /^(?:sin especificar|sin talle|sin color|n\/a|no aplica|[—-])$/i.test(v)?'':v;
}
function exactWebMeasure(title){
  const units={kg:'kg','kilo':'kg','kilos':'kg',g:'g',gr:'g',grs:'g',gramos:'g',ml:'ml',l:'L',litro:'L',litros:'L',u:'unidades',unidad:'unidades',unidades:'unidades',caps:'cápsulas',cápsulas:'cápsulas'};
  const hits=[...String(title).matchAll(/(?:^|[^\p{L}\d])(\d+(?:[.,]\d+)?)\s*(unidades|unidad|gramos|litros|litro|kilos|kilo|cápsulas|caps|kg|grs|gr|ml|g|l|u)(?=$|[^\p{L}\d])/giu)].map(m=>m[1]+' '+units[m[2].toLowerCase()]);
  return new Set(hits).size===1?hits[0]:'';
}
function prepareExistingWebProduct(p){
  const kind=webProductKind(p.category);
  const fallback=kind==='goods'&&p.variants.length<=1?exactWebMeasure(p.name):'';
  const seen=new Set();
  const variants=p.variants.slice(0,150).flatMap(v=>{
    const color=validVariantLabel(v.color);
    let size=validVariantLabel(v.size);
    if(!size&&kind==='clothing'&&/^(?:XXS|XS|S|M|L|XL|XXL|XXXL|[2-5]XL|[2-6][0-9])$/i.test(String(v.rawName||'').trim()))size=String(v.rawName).trim();
    if(!size && kind==='goods' && /^(?:único|unico|por defecto)$/i.test(String(v.rawName||'')))size=fallback;
    if(kind==='goods'&&/^(?:único|unico)$/i.test(size))size=fallback;
    if(!size&&fallback)size=fallback;
    if(!size&&!color)return [];
    const k=JSON.stringify([normalized(color),normalized(size)]);
    if(seen.has(k))return [];
    seen.add(k);return [{color,size,stock:0}];
  });
  if(!variants.length&&fallback)variants.push({color:'',size:fallback,stock:0});
  return {source_web_id:p.id,code:p.sku||p.model||'',title:p.name,brand:p.brand,category:p.category==='Sin categoría'?'':p.category,description:p.description,
    list_price:p.listPrice||'',cash_price:p.cashPrice||'',transfer_price:p.transferPrice||'',visible:false,variants,
    images:p.images.filter(i=>i.url.length<=1024&&/^https:\/\/yvelpgtmmrkiewogumtd[.]supabase[.]co\/storage\/v1\/object\/public\/sportime-products\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+[.](?:jpg|jpeg|png|webp|avif|gif)$/.test(i.url)).slice(0,8).map(i=>({url:i.url,alt:i.alt||'',color:''}))};
}

async function mountOnlineProducts(root,api,existing) {
  const h=(tag,attrs={},kids=[])=>{
    const e=document.createElement(tag);
    for(const [k,v] of Object.entries(attrs)){
      if(k==='class')e.className=v;
      else if(k==='text')e.textContent=v;
      else if(k.startsWith('on'))e.addEventListener(k.slice(2),v);
      else if(k==='value')e.value=v;
      else if(k==='disabled')e.disabled=v;
      else if(v!==false&&v!=null)e.setAttribute(k,v===true?'':v);
    }
    for(const x of [].concat(kids))if(x)e.append(x);
    return e;
  };
  const btn=(text,fn,primary=false,props={})=>h('button',{type:'button',class:'button '+(primary?'primary':'secondary'),text,onclick:fn,...props});
  const fmt=v=>new Intl.NumberFormat('es-AR',{style:'currency',currency:'ARS',maximumFractionDigits:2}).format(v);
  const textKey=x=>String(x??'').trim().toLocaleLowerCase('es');
  const optionKey=(color,size)=>JSON.stringify([textKey(color),textKey(size)]);
  const empty=()=>({code:'',title:'',brand:'',category:'',description:'',list_price:'',cash_price:'',transfer_price:'',visible:false,variants:[],images:[]});
  const loadItems=async()=>{
    const rows=await api.rpc('sportime_admin_web_items_v1',{p_id:null});
    if(!Array.isArray(rows))throw Error('No se pudo abrir la lista de productos.');
    return rows;
  };
  let items=await loadItems(),selected=null,legacyId=null,revision=null,draft=empty(),baseline=JSON.stringify(draft),busy=false,loadingItem=false;
  const dirty=()=>JSON.stringify(draft)!==baseline;
  const panel=h('div',{}), live=h('p',{class:'swe-status',role:'status','aria-live':'polite'});
  const warning=h('p',{class:'swe-status',role:'status','aria-live':'polite'});
  function message(text='',error=false){live.textContent=text;live.dataset.error=String(error);}
  let query='',token=0;
  const choose=h('div',{class:'swe-items'}), count=h('p',{class:'swe-list-tip'});
  const search=h('input',{type:'search','aria-label':'Buscar productos web',placeholder:'Buscar por nombre o código',oninput:e=>{query=e.target.value;renderList();}});
  const createButton=btn('Nuevo producto',()=>void select(null),true);
  const toolsBar=h('div',{class:'panel'},[h('div',{class:'swe-search'},[search,createButton]),count,choose,warning]);
  root.replaceChildren(h('div',{class:'swe'},[h('div',{class:'admin-product-grid swe-layout'},[toolsBar,panel])]));
  function renderList(){
    const known=new Set(items.map(x=>textKey(x.code)).filter(Boolean));
    const linked=new Set(items.map(x=>x.source_web_id).filter(Boolean));
    const choices=[
      ...items.map(x=>({id:x.id,name:x.title,code:x.code,legacy:false})),
      ...existing.filter(x=>!linked.has(x.id)&&!known.has(textKey(x.sku||x.model))).map(x=>({id:x.id,name:x.name,code:x.sku||x.model,legacy:true}))
    ];
    const found=choices.filter(x=>textKey(x.name+' '+x.code).includes(textKey(query)));
    count.textContent=choices.length?found.length+' de '+choices.length+' productos web':'Todavía no cargaste productos web.';
    choose.replaceChildren(...found.map(x=>btn(x.name+(x.code?' · '+x.code:''),()=>void select(x.id,false,x.legacy),
      selected===x.id||legacyId===x.id,{'aria-current':selected===x.id||legacyId===x.id?'true':undefined,disabled:busy||loadingItem})));
    createButton.disabled=busy||loadingItem;
  }
  async function select(id,force=false,isLegacy=false){
    if(busy||loadingItem)return;
    if(!force&&dirty()&&!globalThis.confirm('Hay cambios sin guardar. ¿Querés descartarlos?'))return;
    const thisToken=++token;
    warning.textContent='';
    let next=empty(), rev=null;
    if(id&&isLegacy){
      const source=existing.find(x=>x.id===id);
      if(!source)return;
      next=prepareExistingWebProduct(source);
    }
    if(id&&!isLegacy){
      loadingItem=true;renderList();warning.textContent='Cargando producto…';panel.inert=true;
      try {
        const r=await api.rpc('sportime_admin_web_items_v1',{p_id:id});
        if(!r?.draft||!Number.isInteger(r.revision))throw Error('No se encontró este producto.');
        next=r.draft;rev=r.revision;
      } catch (e) {
        warning.textContent=e.message||'No se pudo cargar el producto.';
        return;
      } finally { loadingItem=false;panel.inert=false;renderList(); }
    }
    if(!root.isConnected||thisToken!==token)return;
    warning.textContent='';selected=id&&!isLegacy?id:null;legacyId=isLegacy?id:null;revision=rev;draft=next;
    baseline=JSON.stringify(draft);message();renderList();renderForm();baseline=JSON.stringify(draft);stateLabelUpdate?.();
  }
  let stateLabelUpdate;
  function renderForm(){
    const published=false;
    const summary=h('p',{class:'swe-tip',id:'swe-review','aria-live':'polite'});
    const pricePreview=h('p',{class:'swe-tip'});
    const stateLabel=h('span',{class:'swe-pill'});
    stateLabelUpdate=()=>{stateLabel.textContent=dirty()?'Cambios sin guardar':'';stateLabel.hidden=!dirty();};
    const variantGrid=h('div',{}),imageGrid=h('div',{class:'image-admin-grid'});
    const optionNames=[];
    const field=(title,value,change,type='text',more={})=>{
      const label=h('span',{text:title});
      const input=h(type==='textarea'?'textarea':'input',{'aria-label':title,type:type==='textarea'?null:type,value,...more,
        oninput:e=>{
          e.target.removeAttribute('aria-invalid');e.target.removeAttribute('aria-describedby');
          e.target.parentElement.querySelector('.swe-error')?.remove();
          change(e.target.value);refresh();
        }});
      if(type==='textarea')input.value=value;
      const wrap=h('label',{class:'field'},[label,input]);return {wrap,label,input};
    };
    const price=(label,k,placeholder)=>field(label,draft[k],v=>{draft[k]=v;},'number',{min:'0',step:'.01',inputmode:'decimal',placeholder});
    const code=field('Código web',draft.code,v=>{draft.code=v;},'text',{maxlength:80,placeholder:'Ej.: REM-001',required:true});
    const article=field('Nombre del artículo',draft.title,v=>{draft.title=v;},'text',{maxlength:160,placeholder:'Ej.: Remera deportiva',required:true});
    const category=field('Categoría',draft.category,v=>{draft.category=v;renameOptions();},'text',{maxlength:80,placeholder:'Ej.: Indumentaria o Suplementos'});
    const webPrice=price('Precio web','list_price','Ej.: 18900');
    const kind=()=>webProductKind(draft.category);
    const stockText=()=>kind()==='clothing'?'Talle':kind()==='goods'?'Presentación':'Talle o presentación';
    const example=()=>kind()==='goods'?'Ej.: Unidad, 500 g o 1 kg':'Ej.: M';
    const quickColor=field('Color para varias variantes','',()=>{},'text',{maxlength:80,placeholder:'Ej.: Rojo'});
    const quickSizes=field('Talles o presentaciones en lote','',()=>{},'text',{placeholder:'Ej.: S, M, L'});
    function renameOptions(){
      for(const [control,index] of optionNames){
        const title=stockText()+' '+(index+1);
        control.label.textContent=title;control.input.setAttribute('aria-label',title);
        control.input.placeholder=example();
      }
      quickSizes.input.placeholder=kind()==='goods'?'Ej.: 250 g, 1 kg o Unidad':'Ej.: S, M, L';
    }
    function refresh(){
      const stock=draft.variants.reduce((sum,v)=>sum+(Number.isInteger(Number(v.stock))&&Number(v.stock)>0?Number(v.stock):0),0);
      const missing=[];
      if(!draft.code.trim())missing.push('código');
      if(!draft.title.trim())missing.push('nombre');
      if(!(Number(draft.list_price)>0))missing.push('precio web');
      if(!draft.variants.length)missing.push('una variante');
      const explicit=v=>String(v??'').trim()!=='';
      const base=Number(draft.list_price);
      pricePreview.textContent=base>0?'Precio base: '+fmt(base)+' · Efectivo: '+fmt(explicit(draft.cash_price)?draft.cash_price:base)+' · Transferencia: '+fmt(explicit(draft.transfer_price)?draft.transfer_price:base):'Si no completás efectivo o transferencia, se usa el precio web.';
      stateLabelUpdate();
      summary.textContent=draft.variants.length+' variante(s) · '+stock+' unidad(es) web · '+draft.images.length+' foto(s). '+(missing.length?'Para una ficha completa falta: '+missing.join(', ')+'.':stock?'Datos básicos completos.':'Stock web en cero: no hay unidades disponibles.');
    }
    function renderVariants(){
      optionNames.length=0;
      variantGrid.replaceChildren(...draft.variants.map((v,i)=>{
        const n=i+1, color=field('Color '+n,v.color,x=>{v.color=x;},'text',{maxlength:80,placeholder:'Ej.: Rojo',onchange:renderImages});
        const size=field(stockText()+' '+n,v.size,x=>{v.size=x;},'text',{maxlength:80,placeholder:example()});
        const stock=field('Stock web '+n,v.stock,x=>{v.stock=x;},'number',{min:0,step:1,inputmode:'numeric',required:true});
        optionNames.push([size,i]);
        return h('div',{class:'swe-row'},[h('b',{text:'Variante '+n}),h('div',{class:'form-grid'},[color.wrap,size.wrap,stock.wrap]),
          btn('Quitar variante '+n,()=>{if(busy)return;draft.variants.splice(i,1);renderVariants();renderImages();refresh();})]);
      }));
    }
    function addOne(){
      if(busy||draft.variants.length>=150)return;
      draft.variants.push({color:'',size:'',stock:0});renderVariants();refresh();
      variantGrid.lastElementChild?.querySelector('input')?.focus();
    }
    function addBatch(){
      if(busy)return;
      const color=quickColor.input.value.trim();
      const sizes=quickSizes.input.value.split(/[,;\n]+/).map(x=>x.trim()).filter(Boolean);
      if(!sizes.length){message('Escribí al menos un talle o presentación para agregar.',true);quickSizes.input.focus();return;}
      if(sizes.some(x=>x.length>80)){message('Cada talle o presentación puede tener hasta 80 caracteres.',true);quickSizes.input.focus();return;}
      const keys=new Set(draft.variants.map(v=>optionKey(v.color,v.size)));
      const added=[];
      for(const size of sizes){
        const key=optionKey(color,size);
        if(!keys.has(key)){keys.add(key);added.push({color,size,stock:0});}
      }
      if(draft.variants.length+added.length>150){message('Podés cargar hasta 150 variantes por artículo.',true);return;}
      draft.variants.push(...added);renderVariants();renderImages();refresh();
      quickSizes.input.value='';
      message(added.length?'Agregaste '+added.length+' variante(s) con stock en cero. Completá las cantidades en las filas.':'Esas combinaciones ya estaban cargadas.');
    }
    function renderImages(){
      const colors=[...new Map(draft.variants.filter(v=>textKey(v.color)).map(v=>[textKey(v.color),v.color.trim()])).values()];
      imageGrid.replaceChildren(...draft.images.map((im,i)=>{
        const exact=colors.find(c=>textKey(c)===textKey(im.color));
        const sel=h('select',{'aria-label':'Color de foto '+(i+1),onchange:e=>{im.color=e.target.value;refresh();}},[
          h('option',{value:'',text:'Foto general'}),...colors.map(c=>h('option',{value:c,text:c})),
          im.color&&!exact?h('option',{value:im.color,text:im.color+' (color quitado; elegí otro)'}):null]);
        sel.value=exact||im.color||'';
        return h('div',{class:'image-admin'},[h('img',{src:im.url,alt:im.alt||draft.title||'Vista previa',loading:'lazy'}),
          h('b',{text:i?'Foto '+(i+1):'Portada del catálogo'}),sel,
          i?btn('Usar de portada',()=>{if(busy)return;draft.images.unshift(...draft.images.splice(i,1));renderImages();refresh();}):null,
          i>1?btn('Subir posición',()=>{if(busy)return;[draft.images[i-1],draft.images[i]]=[draft.images[i],draft.images[i-1]];renderImages();refresh();}):null,
          btn('Quitar de la ficha',()=>{if(busy)return;draft.images.splice(i,1);renderImages();refresh();})]);
      }));
    }
    const picker=h('input',{type:'file',accept:'image/jpeg,image/png,image/webp',multiple:true,'aria-label':'Elegir fotos web',onchange:async e=>{
      if(busy)return;
      const input=e.currentTarget,files=[...input.files];
      if(!files.length)return;
      if(files.length+draft.images.length>8){message('Podés usar hasta 8 fotos.',true);input.value='';return;}
      if(files.some(file=>file.size>8*1024*1024||!['image/jpeg','image/png','image/webp'].includes(file.type))){
        message('Usá JPG, PNG o WebP de hasta 8 MB por foto.',true);input.value='';return;
      }
      lock(true);message('Cargando fotos…');
      try{
        for(const file of files){
          const ext={'image/jpeg':'jpg','image/png':'png','image/webp':'webp'}[file.type],path='online/'+crypto.randomUUID()+'.'+ext;
          draft.images.push({url:await compactPhoto(file),alt:draft.title,color:''});
        }
        message('Fotos cargadas. Elegí el color de cada una y guardá la ficha.');
      }catch(ex){message(ex.message||'No se pudieron subir todas las fotos.',true);}
      finally{input.value='';renderImages();refresh();lock(false);}
    }});
    const section=(n,title,help,children)=>{
      const heading=h('h3',{id:'swe-step-'+n,tabindex:'-1'},[h('span',{class:'swe-number','aria-hidden':'true',text:n}),h('span',{text:title})]);
      return h('section',{class:'swe-section','aria-labelledby':'swe-step-'+n},[heading,h('p',{class:'swe-tip',text:help}),...children]);
    };
    const labels=['Datos','Precios','Variantes y stock','Fotos','Revisar'];
    const form=h('form',{class:'form swe-form',novalidate:true,onsubmit:e=>e.preventDefault()},[
      h('div',{class:'swe-head'},[h('h2',{class:'swe-title',text:draft.title||'Nuevo producto web'}),stateLabel]),
      legacyId?h('p',{class:'swe-req',text:'Completá los talles o presentaciones que falten. El stock web empieza en cero; la ficha publicada y el stock del local no cambian.'}):null,
      h('p',{class:'swe-req',text:'Podés ir directo a cualquier sección y guardar tus cambios sin completar todo.'}),
      h('nav',{class:'swe-nav','aria-label':'Secciones de carga'},labels.map((x,i)=>btn(x,()=>{
        const heading=panel.querySelector('#swe-step-'+(i+1));heading?.focus({preventScroll:true});heading?.parentElement.scrollIntoView({block:'start'});
      }))),
      section(1,'Datos del producto','Código y nombre son obligatorios. El código es propio de la tienda web.',[
        h('div',{class:'form-grid'},[code.wrap,article.wrap]),
        h('div',{class:'form-grid'},[field('Marca',draft.brand,v=>{draft.brand=v;},'text',{maxlength:80,placeholder:'Ej.: Sportime'}).wrap,category.wrap]),
        field('Descripción',draft.description,v=>{draft.description=v;},'textarea',{rows:3,maxlength:8000,placeholder:'Ej.: Tela liviana, corte regular.'}).wrap]),
      section(2,'Precios web','Cargá el precio de lista en pesos. Los otros dos son opcionales.',[
        h('div',{class:'form-grid swe-three'},[webPrice.wrap,price('Efectivo (opcional)','cash_price','Si queda vacío, precio web').wrap,price('Transferencia (opcional)','transfer_price','Si queda vacío, precio web').wrap]),pricePreview]),
      section(3,'Variantes y stock web','Cargá una cantidad por cada combinación. Si el artículo es único, agregá una variante y dejá vacíos el color y el talle.',[
        h('div',{class:'swe-fast'},[h('b',{text:'Carga rápida por color'}),h('p',{class:'swe-tip',text:'Ejemplo: Rojo + S, M, L crea tres variantes separadas con stock en cero.'}),
          h('div',{class:'form-grid'},[quickColor.wrap,quickSizes.wrap]),btn('Agregar combinaciones',addBatch)]),
        variantGrid,btn('Agregar variante',addOne)]),
      section(4,'Fotos del producto','Subí hasta 8 fotos. Asignales color para que aparezcan al seleccionarlo. La primera es la portada; una foto general no reemplaza una de otro color.',[h('label',{class:'button secondary swe-file'},[h('span',{text:'Elegir fotos'}),picker]),imageGrid]),
      section(5,'Revisar y guardar','Revisá los datos que cargaste. Guardarlos no los hace visibles en la tienda.',[
        summary,live,h('div',{class:'swe-actions'},[btn('Guardar cambios',()=>void save(false),true)])])
    ]);
    panel.replaceChildren(form);renderVariants();renderImages();refresh();
    function lock(on){
      busy=on;renderList();
      for(const control of form.querySelectorAll('input, textarea, select, button'))control.disabled=on;
      form.setAttribute('aria-busy',String(on));
    }
    function problem(text,input){
      message(text,true);
      if(input){
        panel.querySelector('.swe-error')?.remove();
        for(const element of panel.querySelectorAll('[aria-invalid="true"]')){
          element.removeAttribute('aria-invalid');element.removeAttribute('aria-describedby');
        }
        const error=h('span',{id:'swe-field-error',class:'swe-error',text});
        input.after(error);input.setAttribute('aria-invalid','true');input.setAttribute('aria-describedby',error.id);
        input.focus();input.scrollIntoView({block:'center'});
      }
    }
    async function save(visible){
      if(busy)return;
      if(!draft.code.trim())return problem('Completá el código web.',code.input);
      if(!draft.title.trim())return problem('Completá el nombre del artículo.',article.input);
      const invalid=[...form.querySelectorAll('input[type="number"]')].find(input=>!input.validity.valid);
      if(invalid)return problem('Revisá el valor de «'+invalid.getAttribute('aria-label')+'».',invalid);
      if(visible&&!(Number(draft.list_price)>0))return problem('Para publicar, cargá un precio web mayor que cero.',webPrice.input);
      if(visible&&!draft.variants.length){problem('Para publicar, agregá al menos una variante.');panel.querySelector('#swe-step-3')?.focus();return;}
      const vkeys=new Set();
      for(const [i,v] of draft.variants.entries()){
        const k=optionKey(v.color,v.size);
        if(vkeys.has(k))return problem('La variante '+(i+1)+' repite una combinación de color y talle.',variantGrid.children[i]?.querySelector('input'));
        vkeys.add(k);
      }
      const colors=new Set(draft.variants.map(v=>textKey(v.color)));
      const unlinked=draft.images.findIndex(im=>textKey(im.color)&&!colors.has(textKey(im.color)));
      if(unlinked>=0)return problem('La foto '+(unlinked+1)+' tiene un color que ya no está en las variantes.',imageGrid.children[unlinked]?.querySelector('select'));
      if(published&&!visible&&!globalThis.confirm('¿Querés quitar esta ficha de la tienda y conservar sus datos?'))return;
      const normalized=structuredClone(draft);normalized.code=normalized.code.trim();normalized.title=normalized.title.trim();normalized.visible=visible;
      normalized.variants=normalized.variants.map(v=>({...v,color:v.color.trim(),size:v.size.trim(),stock:Number(v.stock)}));
      lock(true);message(visible?'Guardando publicación…':'Guardando cambios…');
      let saved=false;
      try{
        const r=await api.rpc('sportime_admin_web_save_v1',{p_id:selected,p_revision:revision,p_form:normalized});
        if(!r?.id)throw Error('No se recibió confirmación del guardado.');
        saved=true;
        try{items=await loadItems();}
        catch{baseline=JSON.stringify(draft);message('La ficha se guardó, pero no se actualizó el listado. Recargá Productos web antes de volver a editar.',true);return;}
        busy=false;renderList();await select(r.id,true);
        message(visible?'Artículo publicado. Precio web: '+fmt(normalized.list_price)+'.':'Cambios guardados. No se publicaron en la tienda.');
      }catch(ex){message(ex.message||'No se pudo guardar el artículo.',true);}
      finally{if(saved&&busy){busy=false;}else lock(false);}
    }
  }
  await select(null,true);
}

async function compactPhoto(file){
 const object=URL.createObjectURL(file);
 try{
  const img=new Image();
  await new Promise((resolve,reject)=>{img.onload=resolve;img.onerror=()=>reject(Error('No se pudo abrir esta foto.'));img.src=object;});
  const scale=Math.min(1,1050/Math.max(img.naturalWidth,img.naturalHeight));
  const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));
  const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0,canvas.width,canvas.height);
  for(const quality of [.85,.75,.65,.52,.4]){
    const image=canvas.toDataURL('image/jpeg',quality);
    if(image.startsWith('data:image/jpeg;base64,')&&image.length<=370000)return image;
  }
  throw Error('Esta foto no se pudo preparar. Probá con una más chica.');
 }finally{URL.revokeObjectURL(object);}
}

}

