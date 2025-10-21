// script.js — Implementación con Strategy, Observer, Factory (Text only), Facade
// y UI + localStorage persistence + cross-tab sync via storage event.

// ------------------------
// Datos iniciales (usuarios)
// ------------------------
const USERS = [
  { username: 'alice', password: '123', friends: ['bob', 'carol', 'david'], customList: ['bob'] },
  { username: 'bob', password: '123', friends: ['alice', 'carol', 'david'], customList: ['alice'] },
  { username: 'carol', password: '123', friends: ['alice', 'bob'], customList: [] },
  { username: 'david', password: '123', friends: ['alice', 'bob'], customList: [] }
];

// ------------------------
// Helpers localStorage
// ------------------------
const LS_POSTS = 'sf_posts_v1';
const LS_NOTIFS = 'sf_notifs_v1';
const LS_CURRENT = 'sf_current_v1';

function save(key, val){ localStorage.setItem(key, JSON.stringify(val)); }
function load(key, fallback){ const r = localStorage.getItem(key); return r ? JSON.parse(r) : fallback; }

if (!localStorage.getItem(LS_POSTS)) save(LS_POSTS, []);
if (!localStorage.getItem(LS_NOTIFS)) save(LS_NOTIFS, {});

// ------------------------
// PATTERN: Factory (TextContent only)
// ------------------------
class TextContent {
  constructor(text){ this.type = 'text'; this.text = text; }
}
class ContentFactory {
  static create(type, data){
    if(type === 'text') return new TextContent(data);
    throw new Error('Unsupported content type');
  }
}

// ------------------------
// PATTERN: Strategy (Privacy)
// ------------------------
class PrivacyStrategy {
  canBeSeenBy(post, user, usersDB){ throw new Error('abstract'); }
}
class PublicStrategy extends PrivacyStrategy {
  canBeSeenBy(post, user){ return true; }
}
class FriendsOnlyStrategy extends PrivacyStrategy {
  canBeSeenBy(post, user, usersDB){
    if(!user) return false;
    const author = usersDB.find(u => u.username === post.author);
    return author && (author.friends.includes(user.username) || post.author === user.username);
  }
}
class CustomListStrategy extends PrivacyStrategy {
  constructor(list){ super(); this.list = list || []; }
  canBeSeenBy(post, user){ return user && this.list.includes(user.username); }
}

// ------------------------
// PATTERN: Post class
// ------------------------
class Post {
  constructor({ id, author, content, privacyStrategy, likes = [], comments = [] }){
    this.id = id || Date.now();
    this.author = author;
    this.content = content;
    this.privacyStrategy = privacyStrategy || new PublicStrategy();
    this.likes = likes;
    this.comments = comments;
  }

  canBeSeenBy(user, usersDB){
    return this.privacyStrategy.canBeSeenBy(this, user, usersDB);
  }

  toggleLike(username){
    if(this.likes.includes(username)) this.likes = this.likes.filter(u => u !== username);
    else this.likes.push(username);
  }

  addComment(comment){ this.comments.push(comment); }
}

// ------------------------
// PATTERN: Observer (NotificationEngine)
// ------------------------
class NotificationEngine {
  constructor(){
    if(NotificationEngine.instance) return NotificationEngine.instance;
    NotificationEngine.instance = this;
  }

  notify(targetUser, event, payload){
    const all = load(LS_NOTIFS, {});
    if(!all[targetUser]) all[targetUser] = [];
    all[targetUser].unshift({
      from: payload.from,
      type: event,
      postId: payload.postId,
      text: payload.text || '',
      timestamp: new Date().toLocaleTimeString()
    });
    save(LS_NOTIFS, all);
    localStorage.setItem('sf_last_notif_ts', Date.now().toString());
  }

  static getPersistent(user){ return load(LS_NOTIFS, {})[user] || []; }
  static clearPersistent(user){ const all = load(LS_NOTIFS, {}); all[user] = []; save(LS_NOTIFS, all); }
}

const notificationEngine = new NotificationEngine();

// ------------------------
// PATTERN: Facade (FeedAlgorithmFacade)
// ------------------------
class FeedAlgorithmFacade {
  constructor(posts, usersDB){ this.posts = posts; this.usersDB = usersDB; }

  _fetchFriendsPosts(currentUser){
    if(!currentUser) return [];
    return this.posts.filter(p => p.author === currentUser.username || currentUser.friends.includes(p.author));
  }

  generateFeed(currentUser){
    const candidate = this._fetchFriendsPosts(currentUser);
    const visible = candidate.filter(p => p.canBeSeenBy(currentUser, this.usersDB));
    visible.sort((a,b) => (b.likes.length + b.comments.length * 2) - (a.likes.length + a.comments.length * 2));
    return visible;
  }
}

// ------------------------
// Utilities
// ------------------------
function loadPosts(){
  const raw = load(LS_POSTS, []);
  return raw.map(obj => {
    const strat = (() => {
      if(obj.privacy?.type === 'public') return new PublicStrategy();
      if(obj.privacy?.type === 'friends') return new FriendsOnlyStrategy();
      if(obj.privacy?.type === 'custom') return new CustomListStrategy(obj.privacy?.list || []);
      return new PublicStrategy();
    })();
    const content = ContentFactory.create('text', obj.content.text);
    return new Post({ id: obj.id, author: obj.author, content, privacyStrategy: strat, likes: obj.likes || [], comments: obj.comments || [] });
  });
}
function savePosts(posts){
  const raw = posts.map(p => ({
    id: p.id,
    author: p.author,
    content: { type: p.content.type, text: p.content.text },
    privacy: (p.privacyStrategy instanceof PublicStrategy) ? { type:'public' }
             : (p.privacyStrategy instanceof FriendsOnlyStrategy) ? { type:'friends' }
             : (p.privacyStrategy instanceof CustomListStrategy) ? { type:'custom', list: p.privacyStrategy.list } : { type:'public' },
    likes: p.likes,
    comments: p.comments
  }));
  save(LS_POSTS, raw);
}

// ------------------------
// UI & App logic
// ------------------------
let CURRENT = null;
let refs = {};

window.addEventListener('load', ()=> {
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

  refs.loginBtn.addEventListener('click', handleLogin);
  refs.logoutBtn.addEventListener('click', handleLogout);
  refs.createPostBtn.addEventListener('click', handleCreatePost);
  refs.markReadBtn.addEventListener('click', handleMarkRead);

  renderUsersList();

  const saved = load(LS_CURRENT, null);
  if(saved){
    const u = USERS.find(x => x.username === saved);
    if(u){ doLogin(u); }
  }

  window.addEventListener('storage', (e) => {
    if(e.key === LS_POSTS || e.key === LS_NOTIFS || e.key === 'sf_last_notif_ts'){
      if(CURRENT) {
        renderFeed();
        renderNotifications();
      }
    }
  });
});

// ----- Auth -----
function handleLogin(){
  const usern = refs.username.value.trim();
  const pass = refs.password.value.trim();
  const u = USERS.find(x => x.username === usern && x.password === pass);
  if(!u){
    refs.loginError.classList.remove('hidden');
    setTimeout(()=> refs.loginError.classList.add('hidden'), 2500);
    return;
  }
  doLogin(u);
}
function doLogin(userObj){
  CURRENT = userObj;
  save(LS_CURRENT, CURRENT.username);
  refs.loginScreen.classList.add('hidden');
  refs.app.classList.remove('hidden');
  refs.currentUserDisplay.textContent = CURRENT.username;
  renderAll();
}
function handleLogout(){
  CURRENT = null;
  localStorage.removeItem(LS_CURRENT);
  refs.app.classList.add('hidden');
  refs.loginScreen.classList.remove('hidden');
}

// ----- Posts -----
function handleCreatePost(){
  const text = refs.postText.value.trim();
  if(!text) return alert('Escribe algo antes de publicar');
  const sel = refs.privacySelect.value;
  let strat = new PublicStrategy();
  if(sel === 'friends') strat = new FriendsOnlyStrategy();
  if(sel === 'custom') strat = new CustomListStrategy(CURRENT.customList || []);
  const content = ContentFactory.create('text', text);
  const post = new Post({ id: Date.now(), author: CURRENT.username, content, privacyStrategy: strat });

  const posts = loadPosts();
  posts.push(post);
  savePosts(posts);
  refs.postText.value = '';

  // Notificar amigos del autor
  CURRENT.friends.forEach(friend => {
    notificationEngine.notify(friend, 'new_post', { from: CURRENT.username, postId: post.id });
  });

  renderFeed();
}

// ----- Feed -----
function renderFeed(){
  const rawPosts = loadPosts();
  const facade = new FeedAlgorithmFacade(rawPosts, USERS);
  const feed = facade.generateFeed(CURRENT);

  refs.feedContainer.innerHTML = '';
  feed.forEach(p => {
    const el = document.createElement('div'); el.className = 'post';
    const header = document.createElement('div'); header.className = 'post-header';
    const authorSpan = document.createElement('span'); authorSpan.className = 'post-author'; authorSpan.textContent = p.author;
    const scoreSpan = document.createElement('span'); scoreSpan.className = 'muted'; scoreSpan.textContent = `(${p.likes.length}♥ · ${p.comments.length}💬)`;
    header.appendChild(authorSpan); header.appendChild(scoreSpan);
    el.appendChild(header);

    const body = document.createElement('div'); body.className = 'post-body';
    body.textContent = p.content.text;
    el.appendChild(body);

    const actions = document.createElement('div'); actions.className = 'post-actions';
    const likeBtn = document.createElement('button'); likeBtn.className = 'like-btn';
    likeBtn.dataset.id = p.id;
    const liked = p.likes.includes(CURRENT.username);
    likeBtn.textContent = liked ? `❤️ Quitar like (${p.likes.length})` : `🤍 Me gusta (${p.likes.length})`;
    if(liked) likeBtn.classList.add('liked');
    likeBtn.addEventListener('click', () => onToggleLike(p.id));
    actions.appendChild(likeBtn);
    el.appendChild(actions);

    const commentsList = document.createElement('div'); commentsList.className = 'comments-list';
    p.comments.forEach(c => {
      const cdiv = document.createElement('div'); cdiv.className = 'comment';
      const b = document.createElement('b'); b.textContent = `${c.author}: `;
      const span = document.createElement('span'); span.textContent = c.text;
      cdiv.appendChild(b); cdiv.appendChild(span);
      if(c.author === CURRENT.username){
        const del = document.createElement('button'); del.textContent = 'Eliminar'; del.style.marginLeft='8px';
        del.addEventListener('click', () => deleteComment(p.id, c.id));
        cdiv.appendChild(del);
      }
      commentsList.appendChild(cdiv);
    });
    el.appendChild(commentsList);

    const cbox = document.createElement('div'); cbox.className = 'comment-box';
    const input = document.createElement('input'); input.className = 'comment-input'; input.placeholder = 'Escribe un comentario...';
    input.addEventListener('keypress', (e)=> { if(e.key==='Enter'){ onAddComment(p.id, input.value); input.value=''; }});
    const cbtn = document.createElement('button'); cbtn.className='comment-btn'; cbtn.textContent='Comentar';
    cbtn.addEventListener('click', ()=> { onAddComment(p.id, input.value); input.value=''; });
    cbox.appendChild(input); cbox.appendChild(cbtn);
    el.appendChild(cbox);

    refs.feedContainer.appendChild(el);
  });
}

// ----- Likes / Comments -----
function onToggleLike(postId){
  const posts = loadPosts();
  const post = posts.find(x => x.id === postId);
  if(!post) return;
  const liked = post.likes.includes(CURRENT.username);
  post.toggleLike(CURRENT.username);

  // Notificar solo si son amigos
  const author = USERS.find(u => u.username === post.author);
  if(!liked && author && author.friends.includes(CURRENT.username) && post.author !== CURRENT.username){
    notificationEngine.notify(post.author, 'like', { from: CURRENT.username, postId: post.id });
  }

  savePosts(posts);
  renderFeed();
  renderNotifications();
}

function onAddComment(postId, text){
  const trimmed = (text||'').trim();
  if(!trimmed) return alert('Escribe un comentario.');
  const posts = loadPosts();
  const post = posts.find(x => x.id === postId);
  if(!post) return;
  const cobj = { id: Date.now() + Math.floor(Math.random()*1000), author: CURRENT.username, text: trimmed, timestamp: new Date().toLocaleTimeString() };
  post.addComment(cobj);

  const author = USERS.find(u => u.username === post.author);
  if(author && author.friends.includes(CURRENT.username) && post.author !== CURRENT.username){
    notificationEngine.notify(post.author, 'comment', { from: CURRENT.username, postId: post.id, text: trimmed });
  }

  savePosts(posts);
  renderFeed();
  renderNotifications();
}

function deleteComment(postId, commentId){
  const posts = loadPosts();
  const post = posts.find(x => x.id === postId);
  if(!post) return;
  const idx = post.comments.findIndex(c => c.id === commentId && c.author === CURRENT.username);
  if(idx === -1) return alert('No puedes eliminar este comentario');
  post.comments.splice(idx,1);
  savePosts(posts);
  renderFeed();
}

// ----- Notifications -----
function renderNotifications(){
  const all = load(LS_NOTIFS, {});
  const my = all[CURRENT.username] || [];
  refs.notificationsList.innerHTML = '';
  if(my.length === 0){
    const li = document.createElement('li'); li.textContent = 'No tienes notificaciones nuevas'; li.style.background='#fafafa';
    refs.notificationsList.appendChild(li); return;
  }
  my.slice(0,20).forEach(n => {
    const li = document.createElement('li');
    let emoji = '🔔';
    if(n.type === 'like') emoji = '❤️';
    else if(n.type === 'comment') emoji = '💬';
    else if(n.type === 'new_post') emoji = '📝';
    li.textContent = `${emoji} ${n.from} (${n.timestamp})`;
    refs.notificationsList.appendChild(li);
  });
}

function handleMarkRead(){
  const all = load(LS_NOTIFS, {});
  all[CURRENT.username] = [];
  save(LS_NOTIFS, all);
  renderNotifications();
  localStorage.setItem('sf_last_notif_ts', Date.now().toString());
}

// ----- Users -----
function renderUsersList(){
  refs.usersList.innerHTML = '';
  USERS.forEach(u => {
    const li = document.createElement('li'); li.textContent = u.username + (u.username===CURRENT?.username ? ' (tú)' : '');
    refs.usersList.appendChild(li);
  });
}

function renderAll(){
  renderFeed();
  renderNotifications();
  renderUsersList();
}

// Seed inicial
function seedIfEmpty(){
  const ps = load(LS_POSTS, []);
  if(ps.length===0){
    const p1 = new Post({ id: 1, author:'alice', content: ContentFactory.create('text','Hola soy Alice!'), privacyStrategy:new PublicStrategy(), likes:[], comments:[] });
    const p2 = new Post({ id: 2, author:'bob', content: ContentFactory.create('text','Buenas noches gamers'), privacyStrategy:new FriendsOnlyStrategy(), likes:['alice'], comments:[{id:111, author:'alice', text:'Nos vemos!', timestamp:'21:00'}] });
    savePosts([p1,p2]);
  }
}
seedIfEmpty();
