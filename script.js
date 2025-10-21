// script.js — Implementación con Strategy, Observer, Factory (Text only), Facade
// y UI + localStorage persistence + cross-tab sync via storage event.

// ------------------------
// Datos iniciales (usuarios)
// ------------------------
const USERS = [
  { username: 'alice', password: '123', friends: ['bob', 'carol', 'david'], customList: ['bob'] },
  { username: 'bob', password: '123', friends: ['alice', 'carol', 'david'], customList: ['alice'] },
  { username: 'carol', password: '123', friends: ['alice', 'bob'], customList: [] },
  { username: 'david', password: '123', friends: ['alice', 'bob'], customList: [] } // 👈 nuevo usuario
];

// ------------------------
// Helpers localStorage
// ------------------------
const LS_POSTS = 'sf_posts_v1';
const LS_NOTIFS = 'sf_notifs_v1';
const LS_SUBS = 'sf_subs_v1'; // subscriptions storage per user: { username: { targetUser: {like:true,comment:false} } }
const LS_CURRENT = 'sf_current_v1';

function save(key, val){ localStorage.setItem(key, JSON.stringify(val)); }
function load(key, fallback){ const r = localStorage.getItem(key); return r ? JSON.parse(r) : fallback; }

// Initialize persistent stores if not present
if (!localStorage.getItem(LS_POSTS)) save(LS_POSTS, []);
if (!localStorage.getItem(LS_NOTIFS)) save(LS_NOTIFS, {});   // {username: [notif,...]}
if (!localStorage.getItem(LS_SUBS)) save(LS_SUBS, {});       // subscriptions map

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
// PATTERN: Post class (Context)
// ------------------------
class Post {
  constructor({ id, author, content, privacyStrategy, likes = [], comments = [] }){
    this.id = id || Date.now();
    this.author = author;
    this.content = content; // instance of TextContent
    this.privacyStrategy = privacyStrategy || new PublicStrategy();
    this.likes = likes;     // array of usernames
    this.comments = comments; // array {id, author, text, timestamp}
  }

  canBeSeenBy(user, usersDB){
    return this.privacyStrategy.canBeSeenBy(this, user, usersDB);
  }

  addLike(username){
    if(!this.likes.includes(username)) this.likes.push(username);
  }
  removeLike(username){
    this.likes = this.likes.filter(u => u !== username);
  }
  toggleLike(username){
    if(this.likes.includes(username)) this.removeLike(username);
    else this.addLike(username);
  }
  addComment(comment){
    this.comments.push(comment);
  }
}

// ------------------------
// PATTERN: Observer (NotificationEngine)
// ------------------------
class NotificationEngine {
  constructor(){
    if(NotificationEngine.instance) return NotificationEngine.instance;
    NotificationEngine.instance = this;
    this.subscribers = {}; // { observerUsername: { targetUser: { event: [callbacks...] } } } (in-memory for live callbacks)
    // persistent notifications stored in localStorage under LS_NOTIFS
  }

  // subscribe to events (in current tab/session) — callback invoked immediately when notify is called in this tab
  subscribe(observerUsername, targetUser, event, callback){
    if(!this.subscribers[observerUsername]) this.subscribers[observerUsername] = {};
    if(!this.subscribers[observerUsername][targetUser]) this.subscribers[observerUsername][targetUser] = {};
    if(!this.subscribers[observerUsername][targetUser][event]) this.subscribers[observerUsername][targetUser][event] = [];
    this.subscribers[observerUsername][targetUser][event].push(callback);
  }

  unsubscribe(observerUsername, targetUser, event, callback){
    const subs = this.subscribers[observerUsername]?.[targetUser]?.[event];
    if(!subs) return;
    if(!callback) { delete this.subscribers[observerUsername][targetUser][event]; return; }
    this.subscribers[observerUsername][targetUser][event] = subs.filter(cb => cb !== callback);
  }

  // notify: create persistent notification for targetUser and call live callbacks for subscribers
  notify(targetUser, event, payload){
    // persist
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

    // trigger in-memory callbacks for subscribers who are watching targetUser for this event
    for(const observer in this.subscribers){
      const subToTarget = this.subscribers[observer]?.[targetUser];
      const cbs = subToTarget?.[event] || [];
      cbs.forEach(cb => {
        try { cb(payload); } catch(e){ console.error('notif cb failed', e); }
      });
    }

    // Also dispatch a storage event hack to help other tabs (we update a helper key)
    localStorage.setItem('sf_last_notif_ts', Date.now().toString());
  }

  // get persistent notifications for user
  static getPersistent(user){ return load(LS_NOTIFS, {})[user] || []; }
  static clearPersistent(user){ const all = load(LS_NOTIFS, {}); all[user] = []; save(LS_NOTIFS, all); }
}

const notificationEngine = new NotificationEngine();

// ------------------------
// PATTERN: Facade (FeedAlgorithmFacade)
// ------------------------
class FeedAlgorithmFacade {
  constructor(posts, usersDB){
    this.posts = posts; this.usersDB = usersDB;
  }

  _fetchFriendsPosts(currentUser){
    if(!currentUser) return [];
    // return posts authored by friends or self
    return this.posts.filter(p => p.author === currentUser.username || currentUser.friends.includes(p.author));
  }

  // generateFeed: apply privacy and order by relevance (likes + comments*2)
  generateFeed(currentUser){
    const candidate = this._fetchFriendsPosts(currentUser);
    const visible = candidate.filter(p => p.canBeSeenBy(currentUser, this.usersDB));
    visible.sort((a,b) => {
      const score = (p) => (p.likes.length + p.comments.length * 2);
      return score(b) - score(a);
    });
    return visible;
  }
}

// ------------------------
// Utilities
// ------------------------
function loadPosts(){
  const raw = load(LS_POSTS, []);
  return raw.map(obj => {
    // reconstruct Post instances and strategies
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
  // serialize posts (strategies as metadata)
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
let CURRENT = null; // currently logged user object from USERS

// DOM refs loaded on window.load
let refs = {};

window.addEventListener('load', ()=> {
  // DOM references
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
  refs.subscriptionsList = document.getElementById('subscriptions-list');
  refs.usersList = document.getElementById('users-list');

  // events
  refs.loginBtn.addEventListener('click', handleLogin);
  refs.logoutBtn.addEventListener('click', handleLogout);
  refs.createPostBtn.addEventListener('click', handleCreatePost);
  refs.markReadBtn.addEventListener('click', handleMarkRead);

  // populate users list UI
  renderUsersList();

  // restore session if any
  const saved = load(LS_CURRENT, null);
  if(saved){
    const u = USERS.find(x => x.username === saved);
    if(u){ doLogin(u); }
  }

  // storage sync: listen changes in other tabs
  window.addEventListener('storage', (e) => {
    if(e.key === LS_POSTS || e.key === LS_NOTIFS || e.key === 'sf_last_notif_ts'){
      if(CURRENT) {
        renderFeed();
        renderNotifications();
        renderSubscriptionsPanel();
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
  // live subscribe callbacks are optional: demonstrate that NotificationEngine can call callbacks
  // (Subscriptions persisted independently; live callbacks used only in this tab)
  attachLiveSubscriptions();
}
function handleLogout(){
  CURRENT = null;
  localStorage.removeItem(LS_CURRENT);
  refs.app.classList.add('hidden');
  refs.loginScreen.classList.remove('hidden');
  // clear in-memory callbacks
  NotificationEngine.instance.subscribers = {};
}

// ----- Posts management -----
function handleCreatePost(){
  const text = refs.postText.value.trim();
  if(!text) return alert('Escribe algo antes de publicar');
  // privacy selection
  const sel = refs.privacySelect.value;
  let strat = new PublicStrategy();
  if(sel === 'friends') strat = new FriendsOnlyStrategy();
  if(sel === 'custom') strat = new CustomListStrategy(CURRENT.customList || []);

  const content = ContentFactory.create('text', text);
  const post = new Post({ id: Date.now(), author: CURRENT.username, content, privacyStrategy: strat, likes: [], comments: [] });

  const posts = loadPosts();
  posts.push(post);
  savePosts(posts);
  refs.postText.value = '';
  // notify subscribers of 'new_post' for author's followers (if anyone subscribed)
  notificationEngine.notify(CURRENT.username, 'new_post', { from: CURRENT.username, postId: post.id });
  renderFeed();
}

// ----- Feed render via Facade -----
function renderFeed(){
  const rawPosts = loadPosts();
  const facade = new FeedAlgorithmFacade(rawPosts, USERS);
  const feed = facade.generateFeed(CURRENT);

  refs.feedContainer.innerHTML = '';
  feed.forEach(p => {
    const el = document.createElement('div'); el.className = 'post';
    // header
    const header = document.createElement('div'); header.className = 'post-header';
    const authorSpan = document.createElement('span'); authorSpan.className = 'post-author'; authorSpan.textContent = p.author;
    const scoreSpan = document.createElement('span'); scoreSpan.className = 'muted'; scoreSpan.textContent = `(${p.likes.length}♥ · ${p.comments.length}💬)`;
    header.appendChild(authorSpan); header.appendChild(scoreSpan);
    el.appendChild(header);

    // content
    const body = document.createElement('div'); body.className = 'post-body';
    body.textContent = p.content.text;
    el.appendChild(body);

    // actions: like button
    const actions = document.createElement('div'); actions.className = 'post-actions';
    const likeBtn = document.createElement('button'); likeBtn.className = 'like-btn';
    likeBtn.dataset.id = p.id;
    const liked = p.likes.includes(CURRENT.username);
    likeBtn.textContent = liked ? `❤️ Quitar like (${p.likes.length})` : `🤍 Me gusta (${p.likes.length})`;
    if(liked) likeBtn.classList.add('liked');
    likeBtn.addEventListener('click', () => onToggleLike(p.id));
    actions.appendChild(likeBtn);
    el.appendChild(actions);

    // comments list
    const commentsList = document.createElement('div'); commentsList.className = 'comments-list';
    p.comments.forEach(c => {
      const cdiv = document.createElement('div'); cdiv.className = 'comment';
      const b = document.createElement('b'); b.textContent = `${c.author}: `;
      const span = document.createElement('span'); span.textContent = c.text;
      cdiv.appendChild(b); cdiv.appendChild(span);
      // delete own comment
      if(c.author === CURRENT.username){
        const del = document.createElement('button'); del.textContent = 'Eliminar'; del.style.marginLeft='8px';
        del.addEventListener('click', () => deleteComment(p.id, c.id));
        cdiv.appendChild(del);
      }
      commentsList.appendChild(cdiv);
    });
    el.appendChild(commentsList);

    // comment input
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

// ----- Like / Comment operations that persist and notify -----
function onToggleLike(postId){
  const posts = loadPosts();
  const post = posts.find(x => x.id === postId);
  if(!post) return;
  const liked = post.likes.includes(CURRENT.username);
  if(liked) post.likes = post.likes.filter(u => u !== CURRENT.username);
  else {
    post.likes.push(CURRENT.username);
    // notify post author (persisted) and also notify subscribers via NotificationEngine
    if(post.author !== CURRENT.username){
      notificationEngine.notify(post.author, 'like', { from: CURRENT.username, postId: post.id });
    }
  }
  savePosts(posts);
  renderFeed();
  renderNotifications();
  // update LS to inform other tabs
  save(LS_POSTS, load(LS_POSTS, []));
}

function onAddComment(postId, text){
  const trimmed = (text||'').trim();
  if(!trimmed) return alert('Escribe un comentario.');
  const posts = loadPosts();
  const post = posts.find(x => x.id === postId);
  if(!post) return;
  const cobj = { id: Date.now() + Math.floor(Math.random()*1000), author: CURRENT.username, text: trimmed, timestamp: new Date().toLocaleTimeString() };
  post.comments.push(cobj);

  // notify post author and subscribers
  if(post.author !== CURRENT.username) {
    notificationEngine.notify(post.author, 'comment', { from: CURRENT.username, postId: post.id, text: trimmed });
  }
  savePosts(posts);
  renderFeed();
  renderNotifications();
  save(LS_POSTS, load(LS_POSTS, []));
}

// delete own comment
function deleteComment(postId, commentId){
  const posts = loadPosts();
  const post = posts.find(x => x.id === postId);
  if(!post) return;
  const idx = post.comments.findIndex(c => c.id === commentId && c.author === CURRENT.username);
  if(idx === -1) return alert('No puedes eliminar este comentario');
  post.comments.splice(idx,1);
  savePosts(posts);
  renderFeed();
  save(LS_POSTS, load(LS_POSTS, []));
}

// ----- Notifications UI -----
function renderNotifications(){
  const all = load(LS_NOTIFS, {});
  const my = all[CURRENT.username] || [];
  refs.notificationsList.innerHTML = '';
  if(my.length === 0){
    const li = document.createElement('li'); li.textContent = 'No tienes notificaciones nuevas'; li.style.background='#fafafa';
    refs.notificationsList.appendChild(li); return;
  }
  my.slice(0,20).forEach(n => {
    const li = document.createElement('li'); li.textContent = `${n.type==='like' ? '❤️' : (n.type==='comment' ? '💬' : '🔔')} ${n.from} • ${n.message} (${n.timestamp})`;
    refs.notificationsList.appendChild(li);
  });
}

// mark read (clear)
function handleMarkRead(){
  const all = load(LS_NOTIFS, {});
  all[CURRENT.username] = [];
  save(LS_NOTIFS, all);
  renderNotifications();
  // notify other tabs
  localStorage.setItem('sf_last_notif_ts', Date.now().toString());
}

// ----- Subscriptions UI: allow user to subscribe/unsubscribe to events of friends -----
function renderSubscriptionsPanel(){
  refs.subscriptionsList.innerHTML = '';
  const subsAll = load(LS_SUBS, {});
  const mySubs = subsAll[CURRENT.username] || {}; // { targetUser: {like:true,comment:false} }

  // for each friend, render controls
  const friends = CURRENT.friends || [];
  friends.forEach(fr => {
    const wrapper = document.createElement('div'); wrapper.className='sub-item';
    const left = document.createElement('div'); left.textContent = fr;
    const right = document.createElement('div'); right.style.display='flex'; right.style.gap='8px';

    // like checkbox
    const likeLabel = document.createElement('label'); likeLabel.style.display='flex'; likeLabel.style.gap='6px';
    const likeChk = document.createElement('input'); likeChk.type='checkbox';
    likeChk.checked = !!(mySubs[fr]?.like);
    likeChk.addEventListener('change', ()=> onToggleSubscription(fr,'like', likeChk.checked));
    likeLabel.appendChild(likeChk); likeLabel.appendChild(document.createTextNode('likes'));

    // comment checkbox
    const commLabel = document.createElement('label'); commLabel.style.display='flex'; commLabel.style.gap='6px';
    const commChk = document.createElement('input'); commChk.type='checkbox';
    commChk.checked = !!(mySubs[fr]?.comment);
    commChk.addEventListener('change', ()=> onToggleSubscription(fr,'comment', commChk.checked));
    commLabel.appendChild(commChk); commLabel.appendChild(document.createTextNode('comments'));

    right.appendChild(likeLabel); right.appendChild(commLabel);
    wrapper.appendChild(left); wrapper.appendChild(right);
    refs.subscriptionsList.appendChild(wrapper);
  });
}

// When toggling subscription we persist and also register/unregister live callbacks
function onToggleSubscription(targetUser, event, enabled){
  const all = load(LS_SUBS, {});
  if(!all[CURRENT.username]) all[CURRENT.username] = {};
  if(!all[CURRENT.username][targetUser]) all[CURRENT.username][targetUser] = { like:false, comment:false };
  all[CURRENT.username][targetUser][event] = !!enabled;
  save(LS_SUBS, all);

  // live subscribe/unsubscribe in NotificationEngine for this tab
  // We'll use a simple callback that shows a small toast in this session when the event happens.
  attachLiveSubscriptions();
}

// attach live subscriptions for current user from LS_SUBS; clears previous callbacks for this user
function attachLiveSubscriptions(){
  // clear possible previous subscriber entries for this observer
  NotificationEngine.instance.subscribers[CURRENT.username] = {}; // reset
  const all = load(LS_SUBS, {});
  const mySubs = all[CURRENT.username] || {};
  for(const target in mySubs){
    const cfg = mySubs[target];
    if(cfg.like){
      notificationEngine.subscribe(CURRENT.username, target, 'like', (payload)=>{
        showToast(`(sub) ${payload.from} le dio like a ${target}'s post`);
      });
    }
    if(cfg.comment){
      notificationEngine.subscribe(CURRENT.username, target, 'comment', (payload)=>{
        showToast(`(sub) ${payload.from} comentó en post de ${target}`);
      });
    }
    // optionally also subscribe to 'new_post'
    if(cfg.new_post){
      notificationEngine.subscribe(CURRENT.username, target, 'new_post', (payload)=>{
        showToast(`(sub) ${target} creó un post`);
      });
    }
  }
}

// ----- Users list panel -----
function renderUsersList(){
  refs.usersList.innerHTML = '';
  USERS.forEach(u => {
    const li = document.createElement('li'); li.textContent = u.username + (u.username===CURRENT?.username ? ' (tú)' : '');
    refs.usersList.appendChild(li);
  });
}

// ----- Render all (feed + notifs + subscriptions) -----
function renderAll(){
  renderFeed();
  renderNotifications();
  renderSubscriptionsPanel();
  renderUsersList();
}

// ----- helper: show small toast message -----
function showToast(msg){
  const t = document.createElement('div'); t.textContent = msg;
  t.style.position='fixed'; t.style.bottom='18px'; t.style.right='18px'; t.style.background='#111'; t.style.color='#fff';
  t.style.padding='10px 14px'; t.style.borderRadius='10px'; t.style.opacity='0.95'; t.style.zIndex='9999';
  document.body.appendChild(t);
  setTimeout(()=> t.remove(), 2600);
}

// ----- renderSubscriptionsPanel on demand (after login) and attach live subs
function renderSubscriptionsPanel(){
  // reuse earlier declared function name, ensure in global scope updated
  // but to avoid duplication, call the functional implementation above by name
  // (we redefined earlier so it's available)
  // No-op here because function already defined earlier; just call it:
  const subsFn = window.renderSubscriptionsPanel || (()=>{});
  subsFn();
}

// attach global functions used by earlier code
window.renderAll = renderAll;
window.renderFeed = renderFeed;
window.renderNotifications = renderNotifications;
window.renderSubscriptionsPanel = renderSubscriptionsPanel;

// ------------------------
// load/save convenience shim for posts (persist & reconstruct)
// ------------------------
function seedIfEmpty(){
  const ps = load(LS_POSTS, []);
  if(ps.length===0){
    // seed a couple posts
    const p1 = new Post({ id: 1, author:'alice', content: ContentFactory.create('text','Hola soy Alice!'), privacyStrategy:new PublicStrategy(), likes:[], comments:[] });
    const p2 = new Post({ id: 2, author:'bob', content: ContentFactory.create('text','Buenas noches gamers'), privacyStrategy:new FriendsOnlyStrategy(), likes:['alice'], comments:[{id:111, author:'alice', text:'Nos vemos!', timestamp:'21:00'}] });
    savePosts([p1,p2]);
  }
}
seedIfEmpty();
