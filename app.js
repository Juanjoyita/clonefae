const users = [
      { username: 'alice', password: '123', friends: ['bob', 'carol'] },
      { username: 'bob', password: '123', friends: ['alice', 'carol'] },
      { username: 'carol', password: '123', friends: ['alice', 'bob'] }
    ];

    let currentUser = null;
    
    // Almacenamiento en memoria (en lugar de localStorage)
    let posts = [];
    let notifications = {};

    // ----- Elementos DOM -----
    let loginBtn, logoutBtn, postBtn;
    let usernameInput, passwordInput, postContentInput;
    let loginScreen, feedScreen, welcomeEl, postsContainer, notifList, notifCount;

    // ----- Inicialización al cargar la página -----
    window.addEventListener('load', () => {
      loginBtn = document.getElementById('login-btn');
      logoutBtn = document.getElementById('logout-btn');
      postBtn = document.getElementById('post-btn');
      usernameInput = document.getElementById('username');
      passwordInput = document.getElementById('password');
      postContentInput = document.getElementById('post-content');
      loginScreen = document.getElementById('login-screen');
      feedScreen = document.getElementById('feed-screen');
      welcomeEl = document.getElementById('welcome');
      postsContainer = document.getElementById('posts-container');
      notifList = document.getElementById('notif-list');
      notifCount = document.getElementById('notif-count');

      loginBtn.addEventListener('click', handleLogin);
      logoutBtn.addEventListener('click', handleLogout);
      postBtn.addEventListener('click', handleCreatePost);

      // Añadir algunos posts de ejemplo
      posts = [
        {
          id: 1,
          author: 'alice',
          content: '¡Hola a todos! Este es mi primer post 😊',
          likes: [],
          comments: []
        },
        {
          id: 2,
          author: 'bob',
          content: '¿Alguien quiere jugar videojuegos esta tarde?',
          likes: ['alice'],
          comments: [
            { id: 101, author: 'alice', text: '¡Yo me apunto!', timestamp: '14:30' }
          ]
        }
      ];
    });

    // ----- Login / Logout -----
    function handleLogin() {
      const username = usernameInput.value.trim();
      const password = passwordInput.value.trim();

      const user = users.find(u => u.username === username && u.password === password);
      if (!user) {
        alert('❌ Usuario o contraseña incorrectos');
        return;
      }

      currentUser = user;
      showFeed();
    }

    function handleLogout() {
      currentUser = null;
      feedScreen.classList.add('hidden');
      loginScreen.classList.remove('hidden');
    }

    // ----- Mostrar feed -----
    function showFeed() {
      loginScreen.classList.add('hidden');
      feedScreen.classList.remove('hidden');
      welcomeEl.textContent = `Hola, ${currentUser.username}`;
      renderPosts();
      renderNotifications();
    }

    // ----- Crear post -----
    function handleCreatePost() {
      const text = (postContentInput.value || '').trim();
      if (!text) {
        alert('⚠️ Escribe algo antes de publicar.');
        return;
      }
      posts.push({
        id: Date.now(),
        author: currentUser.username,
        content: text,
        likes: [],
        comments: []
      });
      postContentInput.value = '';
      renderPosts();
    }

    // ----- Render posts -----
    function renderPosts() {
      const visible = posts.filter(p =>
        p.author === currentUser.username || currentUser.friends.includes(p.author)
      );

      postsContainer.innerHTML = '';

      visible.slice().reverse().forEach(post => {
        const postEl = document.createElement('div');
        postEl.className = 'post';

        // Header: autor
        const header = document.createElement('div');
        header.className = 'post-header';
        header.textContent = '👤 ' + post.author;
        postEl.appendChild(header);

        // Content
        const content = document.createElement('div');
        content.className = 'post-content';
        content.textContent = post.content;
        postEl.appendChild(content);

        // Like button
        const likeBtn = document.createElement('button');
        likeBtn.className = 'like-btn';
        const liked = post.likes.includes(currentUser.username);
        likeBtn.textContent = `${liked ? '❤️ Quitar like' : '🤍 Me gusta'} (${post.likes.length})`;
        likeBtn.addEventListener('click', () => toggleLike(post.id));
        postEl.appendChild(likeBtn);

        // Comments summary
        const commentsSummary = document.createElement('div');
        commentsSummary.className = 'comment-summary';
        commentsSummary.textContent = `💬 ${post.comments.length} comentario(s)`;
        postEl.appendChild(commentsSummary);

        // Comments section
        const commentsSection = document.createElement('div');
        commentsSection.className = 'comment-section';

        const commentsList = document.createElement('div');
        commentsList.className = 'comments-list';
        
        post.comments.forEach(c => {
          const cDiv = document.createElement('div');
          cDiv.className = 'comment';
          const name = document.createElement('b');
          name.textContent = c.author + ': ';
          cDiv.appendChild(name);
          const txt = document.createElement('span');
          txt.textContent = c.text;
          cDiv.appendChild(txt);

          if (c.author === currentUser.username) {
            const delBtn = document.createElement('button');
            delBtn.textContent = 'Eliminar';
            delBtn.addEventListener('click', () => deleteComment(post.id, c.id));
            cDiv.appendChild(delBtn);
          }

          commentsList.appendChild(cDiv);
        });

        commentsSection.appendChild(commentsList);

        // Comment input
        const commentBox = document.createElement('div');
        commentBox.className = 'comment-box';

        const commentInput = document.createElement('input');
        commentInput.className = 'comment-input';
        commentInput.type = 'text';
        commentInput.placeholder = 'Escribe un comentario...';
        commentInput.id = `input-${post.id}`;

        const commentBtn = document.createElement('button');
        commentBtn.textContent = 'Comentar';
        commentBtn.addEventListener('click', () => addComment(post.id));

        // Enter para comentar
        commentInput.addEventListener('keypress', (e) => {
          if (e.key === 'Enter') addComment(post.id);
        });

        commentBox.appendChild(commentInput);
        commentBox.appendChild(commentBtn);

        commentsSection.appendChild(commentBox);
        postEl.appendChild(commentsSection);

        postsContainer.appendChild(postEl);
      });
    }

    // ----- Toggle like -----
    function toggleLike(postId) {
      const post = posts.find(p => p.id === postId);
      if (!post) return;

      const userIndex = post.likes.indexOf(currentUser.username);
      if (userIndex !== -1) {
        post.likes.splice(userIndex, 1);
      } else {
        post.likes.push(currentUser.username);

        // 🔔 NOTIFICAR AL AUTOR DEL POST
        if (post.author !== currentUser.username) {
          if (!notifications[post.author]) notifications[post.author] = [];
          notifications[post.author].push({
            from: currentUser.username,
            type: 'like',
            message: `${currentUser.username} le dio like a tu publicación`,
            timestamp: new Date().toLocaleTimeString()
          });
        }
      }

      renderPosts();
      renderNotifications();
    }

    // ----- Agregar comentario -----
    function addComment(postId) {
      const post = posts.find(p => p.id === postId);
      if (!post) return;

      const input = document.getElementById(`input-${postId}`);
      if (!input) return;
      const text = input.value.trim();
      if (!text) {
        alert('⚠️ Escribe un comentario antes de enviarlo.');
        return;
      }

      const commentObj = {
        id: Date.now() + Math.floor(Math.random() * 1000),
        author: currentUser.username,
        text,
        timestamp: new Date().toLocaleTimeString()
      };
      post.comments.push(commentObj);

      // 🔔 NOTIFICAR AL AUTOR DEL POST
      if (post.author !== currentUser.username) {
        if (!notifications[post.author]) notifications[post.author] = [];
        notifications[post.author].push({
          from: currentUser.username,
          type: 'comment',
          message: `${currentUser.username} comentó en tu publicación: "${text.substring(0, 30)}${text.length > 30 ? '...' : ''}"`,
          timestamp: new Date().toLocaleTimeString()
        });
      }

      input.value = '';
      renderPosts();
      renderNotifications();
    }

    // ----- Eliminar comentario propio -----
    function deleteComment(postId, commentId) {
      const post = posts.find(p => p.id === postId);
      if (!post) return;
      const cIdx = post.comments.findIndex(c => c.id === commentId && c.author === currentUser.username);
      if (cIdx === -1) return alert('No puedes eliminar ese comentario.');

      post.comments.splice(cIdx, 1);
      renderPosts();
    }

    // ----- Render notificaciones -----
    function renderNotifications() {
      const mine = notifications[currentUser.username] || [];
      notifList.innerHTML = '';

      if (mine.length === 0) {
        const li = document.createElement('li');
        li.textContent = 'No tienes notificaciones nuevas';
        li.style.background = '#f5f5f5';
        li.style.borderLeft = '3px solid #ccc';
        notifList.appendChild(li);
        notifCount.classList.add('hidden');
        return;
      }

      // Mostrar badge con contador
      notifCount.textContent = mine.length;
      notifCount.classList.remove('hidden');

      mine.slice(-10).reverse().forEach(n => {
        const li = document.createElement('li');
        li.className = n.type === 'like' ? 'like-notif' : 'comment-notif';
        const icon = n.type === 'like' ? '❤️' : '💬';
        li.textContent = `${icon} ${n.message} (${n.timestamp})`;
        notifList.appendChild(li);
      });
    }