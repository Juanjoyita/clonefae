// script.js — Implementación con Strategy, Observer, Factory (Text only), Facade
// y UI + localStorage persistence + cross-tab sync via storage event.

// ------------------------
// Datos iniciales (usuarios)
// ------------------------

// Constante que contiene usuarios de ejemplo usados por la aplicación.
// Cada usuario tiene: username, password, lista de friends y customList (para privacidad personalizada).
const USERS = [
  { username: 'alice', password: '123', friends: ['bob', 'carol', 'david'], customList: ['bob'] },
  { username: 'bob', password: '123', friends: ['alice', 'carol', 'david'], customList: ['alice'] },
  { username: 'carol', password: '123', friends: ['alice', 'bob'], customList: [] },
  { username: 'david', password: '123', friends: ['alice', 'bob'], customList: [] }
];

// ------------------------
// Helpers localStorage
// ------------------------

// Nombres de claves en localStorage para persistencia:
// LS_POSTS: donde se guardan las publicaciones,
// LS_NOTIFS: donde se guardan notificaciones por usuario,
// LS_CURRENT: username del usuario actualmente conectado.
const LS_POSTS = 'sf_posts_v1';
const LS_NOTIFS = 'sf_notifs_v1';
const LS_CURRENT = 'sf_current_v1';

// Función auxiliar para guardar un valor (serializado con JSON) en localStorage.
function save(key, val){ localStorage.setItem(key, JSON.stringify(val)); }

// Función auxiliar para cargar un valor desde localStorage.
// Si no existe la clave, retorna el valor fallback proporcionado.
function load(key, fallback){ const r = localStorage.getItem(key); return r ? JSON.parse(r) : fallback; }

// Si no existen las claves iniciales en localStorage, las inicializa (posts = [], notifs = {}).
if (!localStorage.getItem(LS_POSTS)) save(LS_POSTS, []);
if (!localStorage.getItem(LS_NOTIFS)) save(LS_NOTIFS, {});

// ------------------------
// PATTERN: Factory (TextContent only)
// ------------------------

// Clase simple que representa contenido de tipo texto.
// Guarda el tipo y el texto; útil para extender más tipos de contenido en el futuro.
class TextContent {
  constructor(text){ this.type = 'text'; this.text = text; }
}

// Factory para crear instancias de contenido según un tipo.
// Actualmente sólo soporta 'text' y lanza error si se pide otro tipo.
class ContentFactory {
  static create(type, data){
    if(type === 'text') return new TextContent(data);
    throw new Error('Unsupported content type');
  }
}

// ------------------------
// PATTERN: Strategy (Privacy)
// ------------------------

// Clase base abstracta para estrategias de privacidad.
// Define la firma canBeSeenBy pero lanza error si no se implementa en las subclases.
class PrivacyStrategy {
  canBeSeenBy(post, user, usersDB){ throw new Error('abstract'); }
}

// Estrategia pública: cualquier usuario (incluso no autenticado) puede ver la publicación.
class PublicStrategy extends PrivacyStrategy {
  canBeSeenBy(post, user){ return true; }
}

// Estrategia "Sólo amigos": sólo pueden ver la publicación el autor y sus amigos.
// Si no hay usuario (por ejemplo visitante no logueado) devuelve false.
class FriendsOnlyStrategy extends PrivacyStrategy {
  canBeSeenBy(post, user, usersDB){
    if(!user) return false;
    // Busca al autor en la base de datos de usuarios para comprobar su lista de amigos.
    const author = usersDB.find(u => u.username === post.author);
    // Devuelve true si el viewer es amigo o si es el propio autor.
    return author && (author.friends.includes(user.username) || post.author === user.username);
  }
}

// Estrategia "Lista personalizada": sólo los usuarios dentro de una lista especificada pueden ver la publicación.
class CustomListStrategy extends PrivacyStrategy {
  constructor(list){ super(); this.list = list || []; } // guarda la lista (o lista vacía)
  canBeSeenBy(post, user){ return user && this.list.includes(user.username); } // true si el usuario está en la lista
}

// ------------------------
// PATTERN: Post class
// ------------------------

// Clase Post: representa una publicación con id, autor, contenido, estrategia de privacidad, likes y comentarios.
class Post {
  constructor({ id, author, content, privacyStrategy, likes = [], comments = [] }){
    this.id = id || Date.now(); // id - si no se pasa, usa timestamp
    this.author = author; // username del autor
    this.content = content; // instancia de TextContent (u otro tipo si se añadiera)
    this.privacyStrategy = privacyStrategy || new PublicStrategy(); // estrategia de privacidad por defecto pública
    this.likes = likes; // array de usernames que han dado like
    this.comments = comments; // array de comentarios (objetos)
  }

  // Delegación a la estrategia de privacidad para decidir si un usuario puede ver la publicación.
  canBeSeenBy(user, usersDB){
    return this.privacyStrategy.canBeSeenBy(this, user, usersDB);
  }

  // Alterna el like del username: si ya existía lo quita, si no lo añade.
  toggleLike(username){
    if(this.likes.includes(username)) this.likes = this.likes.filter(u => u !== username);
    else this.likes.push(username);
  }

  // Añade un comentario (objeto con id, author, text, timestamp).
  addComment(comment){ this.comments.push(comment); }
}

// ------------------------
// PATTERN: Observer (NotificationEngine)
// ------------------------

// Motor de notificaciones que implementa un singleton simple (NotificationEngine.instance).
// Guarda notificaciones por usuario en localStorage y actualiza una marca temporal.
class NotificationEngine {
  constructor(){
    if(NotificationEngine.instance) return NotificationEngine.instance; // si ya existe, retorna la instancia existente
    NotificationEngine.instance = this; // guarda la instancia única
  }

  // Método para notificar a un usuario objetivo sobre un evento (tipo: like, comment, new_post).
  // payload contiene from, postId, text opcional.
  notify(targetUser, event, payload){
    const all = load(LS_NOTIFS, {}); // carga todas las notificaciones
    if(!all[targetUser]) all[targetUser] = []; // inicializa array si no existe
    all[targetUser].unshift({ // agrega al inicio (más recientes primero)
      from: payload.from,
      type: event,
      postId: payload.postId,
      text: payload.text || '',
      timestamp: new Date().toLocaleTimeString() // marca temporal legible
    });
    save(LS_NOTIFS, all); // guarda de vuelta en localStorage
    // Actualiza una clave separada con timestamp para detectar cambios cross-tab vía el evento 'storage'.
    localStorage.setItem('sf_last_notif_ts', Date.now().toString());
  }

  // Método estático: obtener notificaciones persistentes de un usuario (devuelve arreglo o []).
  static getPersistent(user){ return load(LS_NOTIFS, {})[user] || []; }

  // Método estático: limpiar notificaciones persistentes de un usuario (vacía el array y guarda).
  static clearPersistent(user){ const all = load(LS_NOTIFS, {}); all[user] = []; save(LS_NOTIFS, all); }
}

// Crea la instancia (singleton) del motor de notificaciones para usar en la app.
const notificationEngine = new NotificationEngine();

// ------------------------
// PATTERN: Facade (FeedAlgorithmFacade)
// ------------------------

// Fachada que encapsula la lógica de generación del feed: filtrado por amigos, visibilidad y ordenamiento.
class FeedAlgorithmFacade {
  constructor(posts, usersDB){ this.posts = posts; this.usersDB = usersDB; }

  // Método privado (convención _ ) que obtiene las publicaciones hechas por el usuario actual y sus amigos.
  _fetchFriendsPosts(currentUser){
    if(!currentUser) return []; // si no hay usuario conectado devuelve vacío
    return this.posts.filter(p => p.author === currentUser.username || currentUser.friends.includes(p.author));
  }

  // Genera el feed final aplicando visibilidad y ordenando por "score" (likes + comentarios*2).
  generateFeed(currentUser){
    const candidate = this._fetchFriendsPosts(currentUser); // posts de interés
    const visible = candidate.filter(p => p.canBeSeenBy(currentUser, this.usersDB)); // filtra por privacidad
    // Orden descendente según una métrica sencilla: likes + 2 * comments
    visible.sort((a,b) => (b.likes.length + b.comments.length * 2) - (a.likes.length + a.comments.length * 2));
    return visible;
  }
}

// ------------------------
// Utilities
// ------------------------

// loadPosts: lee desde localStorage y reconstruye instancias de Post con su estrategia y contenido.
function loadPosts(){
  const raw = load(LS_POSTS, []); // array crudo serializado
  return raw.map(obj => {
    // Reconstrucción de la estrategia de privacidad según el objeto serializado.
    const strat = (() => {
      if(obj.privacy?.type === 'public') return new PublicStrategy();
      if(obj.privacy?.type === 'friends') return new FriendsOnlyStrategy();
      if(obj.privacy?.type === 'custom') return new CustomListStrategy(obj.privacy?.list || []);
      return new PublicStrategy(); // fallback
    })();
    // Reconstruye el contenido usando la fábrica (aquí siempre 'text').
    const content = ContentFactory.create('text', obj.content.text);
    // Crea una nueva instancia Post con los datos restaurados.
    return new Post({ id: obj.id, author: obj.author, content, privacyStrategy: strat, likes: obj.likes || [], comments: obj.comments || [] });
  });
}

// savePosts: serializa las instancias Post para guardarlas en localStorage.
function savePosts(posts){
  const raw = posts.map(p => ({
    id: p.id,
    author: p.author,
    content: { type: p.content.type, text: p.content.text },
    // Serializa la estrategia de privacidad en un objeto sencillo con type (y lista si es custom).
    privacy: (p.privacyStrategy instanceof PublicStrategy) ? { type:'public' }
             : (p.privacyStrategy instanceof FriendsOnlyStrategy) ? { type:'friends' }
             : (p.privacyStrategy instanceof CustomListStrategy) ? { type:'custom', list: p.privacyStrategy.list } : { type:'public' },
    likes: p.likes,
    comments: p.comments
  }));
  save(LS_POSTS, raw); // guarda el array serializado
}

// ------------------------
// UI & App logic
// ------------------------

// Variables globales para el usuario actual (CURRENT) y referencias al DOM (refs).
let CURRENT = null;
let refs = {};

// Se ejecuta cuando la ventana termina de cargar.
window.addEventListener('load', ()=> {
  // Almacena referencias a elementos del DOM que usará la app.
  refs.loginScreen = document.getElementById('login-screen');
  refs.username = document.getElementById('username');
  refs.password = document.getElementById('password');
  refs.loginBtn = document.getElementById('login-btn');
  refs.loginError = document.getElementById('login-error');
  refs.app = document.getElementById('app');
  refs.currentUserDisplay = document.getElementById('current-user-display');
  refs.logoutBtn = document.getElementById('logout-btn');
  refs.postText = document.getElementById('post-text');
  refs.privacySelect = document.getElementById('privacy-select');
  refs.createPostBtn = document.getElementById('create-post-btn');
  refs.feedContainer = document.getElementById('feed-container');
  refs.notificationsList = document.getElementById('notifications-list');
  refs.markReadBtn = document.getElementById('mark-read-btn');
  refs.usersList = document.getElementById('users-list');

  // Asigna event listeners a botones principales.
  refs.loginBtn.addEventListener('click', handleLogin);
  refs.logoutBtn.addEventListener('click', handleLogout);
  refs.createPostBtn.addEventListener('click', handleCreatePost);
  refs.markReadBtn.addEventListener('click', handleMarkRead);

  // Renderiza la lista de usuarios en la UI.
  renderUsersList();

  // Comprueba si hay un usuario guardado en localStorage (sesión persistente).
  const saved = load(LS_CURRENT, null);
  if(saved){
    const u = USERS.find(x => x.username === saved);
    if(u){ doLogin(u); } // si existe, inicia sesión automáticamente
  }

  // Escucha cambios en localStorage desde otras pestañas (cross-tab sync).
  window.addEventListener('storage', (e) => {
    // Si cambian posts o notificaciones o la marca temporal, volver a renderizar si hay usuario conectado.
    if(e.key === LS_POSTS || e.key === LS_NOTIFS || e.key === 'sf_last_notif_ts'){
      if(CURRENT) {
        renderFeed();
        renderNotifications();
      }
    }
  });
});

// ----- Auth -----
// Manejo del login cuando el usuario pulsa el botón de inicio de sesión.
function handleLogin(){
  const usern = refs.username.value.trim(); // username ingresado (sin espacios)
  const pass = refs.password.value.trim(); // password ingresado (sin espacios)
  // Busca coincidencia en la lista USERS.
  const u = USERS.find(x => x.username === usern && x.password === pass);
  if(!u){
    // Si no existe, muestra un error temporal (oculta después de 2.5s).
    refs.loginError.classList.remove('hidden');
    setTimeout(()=> refs.loginError.classList.add('hidden'), 2500);
    return;
  }
  doLogin(u); // si coincide, procede a iniciar sesión
}
// Realiza la rutina de "login": asigna CURRENT, guarda en localStorage y actualiza UI.
function doLogin(userObj){
  CURRENT = userObj;
  save(LS_CURRENT, CURRENT.username); // guarda username para sesión persistente
  refs.loginScreen.classList.add('hidden'); // oculta pantalla de login
  refs.app.classList.remove('hidden'); // muestra la app
  refs.currentUserDisplay.textContent = CURRENT.username; // muestra username actual
  renderAll(); // renderiza feed, notificaciones y lista de usuarios
}
// Maneja logout: limpia CURRENT, remueve dato en localStorage y ajusta UI.
function handleLogout(){
  CURRENT = null;
  localStorage.removeItem(LS_CURRENT);
  refs.app.classList.add('hidden');
  refs.loginScreen.classList.remove('hidden');
}

// ----- Posts -----
// Crea una nueva publicación cuando el usuario pulsa el botón correspondiente.
function handleCreatePost(){
  const text = refs.postText.value.trim(); // texto del post (sin espacios alrededor)
  if(!text) return alert('Escribe algo antes de publicar'); // evita posts vacíos
  const sel = refs.privacySelect.value; // lee la opción de privacidad del select
  let strat = new PublicStrategy(); // por defecto pública
  if(sel === 'friends') strat = new FriendsOnlyStrategy(); // friends-only si seleccionado
  if(sel === 'custom') strat = new CustomListStrategy(CURRENT.customList || []); // custom si seleccionado
  const content = ContentFactory.create('text', text); // crea contenido vía factory
  const post = new Post({ id: Date.now(), author: CURRENT.username, content, privacyStrategy: strat }); // instancia Post

  const posts = loadPosts(); // carga posts actuales desde localStorage
  posts.push(post); // añade el nuevo post
  savePosts(posts); // guarda de nuevo

  refs.postText.value = ''; // limpia el textarea/input del post

  // Notificar a cada amigo del autor que hay una nueva publicación.
  CURRENT.friends.forEach(friend => {
    notificationEngine.notify(friend, 'new_post', { from: CURRENT.username, postId: post.id });
  });

  renderFeed(); // actualiza el feed en pantalla
}

// ----- Feed -----
// Renderiza el feed: construye DOM para cada publicación visible.
function renderFeed(){
  const rawPosts = loadPosts(); // carga posts desde localStorage
  const facade = new FeedAlgorithmFacade(rawPosts, USERS); // crea la fachada del algoritmo de feed
  const feed = facade.generateFeed(CURRENT); // obtiene posts filtrados y ordenados

  refs.feedContainer.innerHTML = ''; // limpia el contenedor del feed
  feed.forEach(p => {
    // Crea el elemento principal de la publicación
    const el = document.createElement('div'); el.className = 'post';
    // Header (autor y puntuación rápida)
    const header = document.createElement('div'); header.className = 'post-header';
    const authorSpan = document.createElement('span'); authorSpan.className = 'post-author'; authorSpan.textContent = p.author;
    const scoreSpan = document.createElement('span'); scoreSpan.className = 'muted'; scoreSpan.textContent = `(${p.likes.length}♥ · ${p.comments.length}💬)`;
    header.appendChild(authorSpan); header.appendChild(scoreSpan);
    el.appendChild(header);

    // Cuerpo con el texto del post
    const body = document.createElement('div'); body.className = 'post-body';
    body.textContent = p.content.text;
    el.appendChild(body);

    // Zona de acciones (ej. like)
    const actions = document.createElement('div'); actions.className = 'post-actions';
    const likeBtn = document.createElement('button'); likeBtn.className = 'like-btn';
    likeBtn.dataset.id = p.id; // almacena id del post en dataset del botón
    const liked = p.likes.includes(CURRENT.username); // comprueba si el usuario actual ya ha dado like
    // Texto del botón varía si ya está likeado o no
    likeBtn.textContent = liked ? `❤️ Quitar like (${p.likes.length})` : `🤍 Me gusta (${p.likes.length})`;
    if(liked) likeBtn.classList.add('liked'); // añade clase visual si ya le dió like
    // Añade listener para manejar toggle del like (función definida más abajo)
    likeBtn.addEventListener('click', () => onToggleLike(p.id));
    actions.appendChild(likeBtn);
    el.appendChild(actions);

    // Lista de comentarios
    const commentsList = document.createElement('div'); commentsList.className = 'comments-list';
    p.comments.forEach(c => {
      const cdiv = document.createElement('div'); cdiv.className = 'comment';
      const b = document.createElement('b'); b.textContent = `${c.author}: `;
      const span = document.createElement('span'); span.textContent = c.text;
      cdiv.appendChild(b); cdiv.appendChild(span);
      // Si el comentario es del usuario actual, le permite eliminarlo
      if(c.author === CURRENT.username){
        const del = document.createElement('button'); del.textContent = 'Eliminar'; del.style.marginLeft='8px';
        del.addEventListener('click', () => deleteComment(p.id, c.id));
        cdiv.appendChild(del);
      }
      commentsList.appendChild(cdiv);
    });
    el.appendChild(commentsList);

    // Caja de comentario: input + botón (se añade soporte para Enter en el input)
    const cbox = document.createElement('div'); cbox.className = 'comment-box';
    const input = document.createElement('input'); input.className = 'comment-input'; input.placeholder = 'Escribe un comentario...';
    input.addEventListener('keypress', (e)=> { if(e.key==='Enter'){ onAddComment(p.id, input.value); input.value=''; }});
    const cbtn = document.createElement('button'); cbtn.className='comment-btn'; cbtn.textContent='Comentar';
    cbtn.addEventListener('click', ()=> { onAddComment(p.id, input.value); input.value=''; });
    cbox.appendChild(input); cbox.appendChild(cbtn);
    el.appendChild(cbox);

    // Añade la publicación completa al contenedor del feed
    refs.feedContainer.appendChild(el);
  });
}

// ----- Likes / Comments -----
// Maneja el toggle de like: actualiza modelo y notifica si corresponde.
function onToggleLike(postId){
  const posts = loadPosts(); // carga posts
  const post = posts.find(x => x.id === postId); // busca el post por id
  if(!post) return;
  const liked = post.likes.includes(CURRENT.username); // estado previo
  post.toggleLike(CURRENT.username); // alterna like en el objeto

  // Notificar al autor sólo si eran amigos y se acaba de añadir un like (no cuando lo quita)
  const author = USERS.find(u => u.username === post.author);
  if(!liked && author && author.friends.includes(CURRENT.username) && post.author !== CURRENT.username){
    notificationEngine.notify(post.author, 'like', { from: CURRENT.username, postId: post.id });
  }

  savePosts(posts); // guarda cambios
  renderFeed(); // actualiza vista
  renderNotifications(); // actualiza notificaciones en UI
}

// Añade un comentario al post identificado.
function onAddComment(postId, text){
  const trimmed = (text||'').trim(); // limpia espacios
  if(!trimmed) return alert('Escribe un comentario.'); // evita comentarios vacíos
  const posts = loadPosts();
  const post = posts.find(x => x.id === postId);
  if(!post) return;
  // Crea un objeto comentario con id relativamente único, autor y timestamp.
  const cobj = { id: Date.now() + Math.floor(Math.random()*1000), author: CURRENT.username, text: trimmed, timestamp: new Date().toLocaleTimeString() };
  post.addComment(cobj); // añade comentario al post

  // Notifica al autor si son amigos y el autor no es el mismo que comenta.
  const author = USERS.find(u => u.username === post.author);
  if(author && author.friends.includes(CURRENT.username) && post.author !== CURRENT.username){
    notificationEngine.notify(post.author, 'comment', { from: CURRENT.username, postId: post.id, text: trimmed });
  }

  savePosts(posts); // guarda
  renderFeed(); // actualiza feed
  renderNotifications(); // actualiza notifs
}

// Elimina un comentario si pertenece al usuario actual.
function deleteComment(postId, commentId){
  const posts = loadPosts();
  const post = posts.find(x => x.id === postId);
  if(!post) return;
  // Busca índice del comentario que tenga ese id y sea autor el usuario actual.
  const idx = post.comments.findIndex(c => c.id === commentId && c.author === CURRENT.username);
  if(idx === -1) return alert('No puedes eliminar este comentario'); // protección: sólo el autor puede borrar
  post.comments.splice(idx,1); // elimina el comentario del array
  savePosts(posts);
  renderFeed(); // refresca la vista del feed
}

// ----- Notifications -----
// Renderiza la lista de notificaciones del usuario actual.
function renderNotifications(){
  const all = load(LS_NOTIFS, {}); // carga todas las notificaciones
  const my = all[CURRENT.username] || []; // obtiene las del usuario actual (o [])
  refs.notificationsList.innerHTML = ''; // limpia la lista en DOM
  if(my.length === 0){
    // Si no hay notificaciones, muestra un ítem indicando que no hay novedades.
    const li = document.createElement('li'); li.textContent = 'No tienes notificaciones nuevas'; li.style.background='#fafafa';
    refs.notificationsList.appendChild(li); return;
  }
  // Muestra hasta las primeras 20 notificaciones (más recientes primero por cómo se insertan).
  my.slice(0,20).forEach(n => {
    const li = document.createElement('li');
    let emoji = '🔔'; // emoji por defecto
    if(n.type === 'like') emoji = '❤️';
    else if(n.type === 'comment') emoji = '💬';
    else if(n.type === 'new_post') emoji = '📝';
    // Texto visible para la notificación: emoji + remitente + hora.
    li.textContent = `${emoji} ${n.from} (${n.timestamp})`;
    refs.notificationsList.appendChild(li);
  });
}

// Marca todas las notificaciones como leídas (vacía el array del usuario en localStorage).
function handleMarkRead(){
  const all = load(LS_NOTIFS, {});
  all[CURRENT.username] = []; // vacía las notifs del usuario actual
  save(LS_NOTIFS, all); // guarda
  renderNotifications(); // refresca la vista
  // Actualiza la marca temporal para notificar a otras pestañas si usan sf_last_notif_ts.
  localStorage.setItem('sf_last_notif_ts', Date.now().toString());
}

// ----- Users -----
// Renderiza la lista de usuarios en la UI (sidebar u otro elemento).
function renderUsersList(){
  refs.usersList.innerHTML = '';
  USERS.forEach(u => {
    // Muestra "(tú)" junto al username si coincide con el usuario actual (uso de optional chaining para evitar error si CURRENT es null).
    const li = document.createElement('li'); li.textContent = u.username + (u.username===CURRENT?.username ? ' (tú)' : '');
    refs.usersList.appendChild(li);
  });
}

// Renderiza todo: feed, notificaciones y lista de usuarios (utilizado tras login y cuando se actualiza el estado).
function renderAll(){
  renderFeed();
  renderNotifications();
  renderUsersList();
}

// Seed inicial
// Si no hay posts en localStorage, crea dos posts de ejemplo para poblar la app.
function seedIfEmpty(){
  const ps = load(LS_POSTS, []);
  if(ps.length===0){
    const p1 = new Post({ id: 1, author:'alice', content: ContentFactory.create('text','Hola soy Alice!'), privacyStrategy:new PublicStrategy(), likes:[], comments:[] });
    const p2 = new Post({ id: 2, author:'bob', content: ContentFactory.create('text','Buenas noches gamers'), privacyStrategy:new FriendsOnlyStrategy(), likes:['alice'], comments:[{id:111, author:'alice', text:'Nos vemos!', timestamp:'21:00'}] });
    savePosts([p1,p2]); // guarda los posts semilla
  }
}
seedIfEmpty(); // ejecuta la semilla al cargar el script
