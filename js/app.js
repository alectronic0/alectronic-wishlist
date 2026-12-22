document.addEventListener('DOMContentLoaded', () => {
  // The skip link targets whatever id <main> has (catalogue, home or a generated one)
  const main = document.querySelector('main');
  if (main) {
    if (!main.id) {
      main.id = 'main';
    }
    main.tabIndex = -1;
  }
  const skipHTML = main ? `<a class="skip-link" href="#${main.id}">Skip to content</a>` : '';
  const headerHTML = `
    ${skipHTML}
    <div class="site-strip">This list is still being organised. Last updated <span class="header-date"></span>.</div>
    <header class="site-nav"></header>
  `;
  // The deployed index.html is prerendered with this layout already baked in, older bakes lack the skip link
  if (document.querySelector('header.site-nav')) {
    if (!document.querySelector('.skip-link')) {
      document.body.insertAdjacentHTML('afterbegin', skipHTML);
    }
    return;
  }
  const footerHTML = `
    <footer id="footer" class="site-footer">
      <p>&copy; <span class="year">${new Date().getFullYear()}</span> Alec, gift.alec.today. All rights reserved.</p>
      <p>Powered by <a href="https://alec.today/" target="_blank" rel="noopener">Alec Doran-Twyford (Alectronic&trade;)</a></p>
    </footer>
  `;
  document.body.insertAdjacentHTML('afterbegin', headerHTML);
  document.body.insertAdjacentHTML('beforeend', footerHTML);
});
document.addEventListener('DOMContentLoaded', () => {
  const SITE_CONTENT = window.SITE_CONTENT;
  if (!SITE_CONTENT) return;

  if (SITE_CONTENT.meta && SITE_CONTENT.meta.updatedAt) {
    const d = new Date(SITE_CONTENT.meta.updatedAt);
    document.querySelectorAll('.header-date').forEach(el => el.textContent = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }));
  }

  // --- shared catalogue (index, lego, zelda, videogames, boardgames, books, junk, health, grooming, consumables) ---
  const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, char => HTML_ESCAPES[char]);
  }

  // Hub icons are either an image path (img/icons/*.svg) or an emoji
  function iconHtml(value) {
    if (/\.(svg|png)$/.test(value || '')) {
      return `<img src="${escapeHtml(value)}" alt="">`;
    }
    return `<span>${escapeHtml(value || '')}</span>`;
  }

  // Data titles carry emoji from the old design; headings and chips are plain text now
  function plainLabel(text) {
    return String(text || '').replace(/\p{Extended_Pictographic}|️|‍/gu, '').replace(/\s+/g, ' ').trim();
  }

  function isPrice(text) {
    return /^~?£/.test(text || '');
  }

  // Card data is scraped from other sites: only plain web addresses may become links or pictures
  function webUrl(url) {
    return /^https?:\/\//i.test(url || '') ? url : '';
  }

  function externalLink(href, label, className) {
    return `<a class="${className}" href="${escapeHtml(webUrl(href))}" target="_blank" rel="noopener">${escapeHtml(label)}</a>`;
  }

  function formatDatePill(dateStr) {
    if (!dateStr) return '';
    const d = new Date(dateStr);
    if (!isNaN(d.getTime())) {
      return d.toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
    }
    return dateStr;
  }

  function itemCard(item) {
    const img = webUrl(item.img);
    const url = webUrl(item.url);
    const picture = img
      ? `<img src="${escapeHtml(img)}" alt="" loading="lazy" referrerpolicy="no-referrer">`
      : '<span class="item-card__blank">No picture yet</span>';
    const mediaClass = `item-card__media${item.cover ? ' item-card__media--cover' : ''}${img ? '' : ' item-card__media--blank'}`;
    const media = url
      ? `<a class="${mediaClass}" href="${escapeHtml(url)}" target="_blank" rel="noopener" tabindex="-1" aria-hidden="true">${picture}</a>`
      : `<div class="${mediaClass}">${picture}</div>`;
    const title = url ? externalLink(url, item.name, 'item-card__link') : escapeHtml(item.name);

    const dateTag = item.orderDate
      ? `<span class="tag tag--date" title="Order date: ${escapeHtml(item.orderDate)}">Ordered ${escapeHtml(formatDatePill(item.orderDate))}</span>`
      : (item.dateAdded ? `<span class="tag tag--date" title="Added on: ${escapeHtml(item.dateAdded)}">Added ${escapeHtml(formatDatePill(item.dateAdded))}</span>` : '');

    const verifiedTag = item.validated
      ? `<span class="tag tag--verified" title="Digitally verified via automated order/collection">✓ Verified</span>`
      : '';

    const footer = [
      item.price ? `<span class="item-card__price">${escapeHtml(item.price)}</span>` : '',
      item.status ? `<span class="tag">${escapeHtml(item.status)}</span>` : '',
      item.owned ? '<span class="tag tag--owned">Owned</span>' : '',
      item.toneLabel ? `<span class="tag tag--${item.tone}">${escapeHtml(item.toneLabel)}</span>` : '',
      ...(item.tags || []).map(tag => `<span class="tag">${escapeHtml(tag)}</span>`),
      dateTag,
      verifiedTag
    ].join('');
    const toneClass = item.tone ? ` item-card--${item.tone}` : '';
    return `
      <article class="item-card${toneClass}" title="${escapeHtml(item.name)}">
        ${media}
        <h3 class="item-card__title">${title}</h3>
        ${item.meta ? `<p class="item-card__meta">${escapeHtml(item.meta)}</p>` : ''}
        <div class="item-card__footer">${footer}</div>
        ${item.extraHtml || ''}
      </article>`;
  }

  /**
   * One list page: heading, everything/wanted/owned tabs, group chips and card grids.
   * config: { title, lede, links[{label, href}], introHtml, note, noteLinks[], groups[{key, label}], sectioned, wanted[], owned[] }
   * Optional: banner (text shown above everything); item.tone ('green' | 'amber' | 'red') + item.toneLabel colour a card.
   * filters[{key, label}] turns the chips into a filter on item.filter, leaving item.group for the
   * sections; item.subgroups[] splits a section further, one heading level each (books: type → author → series),
   * with item.subgroupNotes[] (trusted HTML) shown under that level's heading.
   * toneTabs[{key, label}] adds a second row of tabs that filters on item.tone.
   */
  function renderCatalogue(root, config) {
    const VIEWS = [
      { key: 'wanted', label: 'Wanted' },
      { key: 'owned', label: 'Already owned' }
    ].filter(view => config[view.key].length > 0);
    const state = { tab: 'all', group: 'all', tone: 'all', expanded: new Set() };

    const chipKey = item => (config.filters ? item.filter : item.group);

    function listHtml(items, groups, headingTag) {
      if (items.length === 0) {
        return '<p class="catalogue__empty">Nothing here for this filter.</p>';
      }
      const grid = cards => `<div class="item-grid">${cards.map(itemCard).join('')}</div>`;
      const levelsOf = card => card.subgroups || (card.subgroup ? [card.subgroup] : []);
      const subgrouped = (cards, level = 0) => {
        const keys = [...new Set(cards.map(card => levelsOf(card)[level] || ''))];
        if (keys.length === 1 && !keys[0]) {
          return grid(cards);
        }
        const tag = `h${Math.min(6, Number(headingTag.slice(1)) + 1 + level)}`;
        const blocks = keys.map(key => {
          const inSub = cards.filter(card => (levelsOf(card)[level] || '') === key);
          const body = subgrouped(inSub, level + 1);
          const note = (inSub[0].subgroupNotes || [])[level];
          const noteHtml = note ? `<p class="catalogue__subnote">${note}</p>` : '';
          if (!key) {
            return `<div class="catalogue__subgroup">${body}</div>`;
          }
          // Top-level series start as one row of cards; fitSubgroups() decides whether the toggle is needed
          const expanded = state.expanded.has(key);
          const collapsed = level === 0 && !expanded ? ' is-collapsed' : '';
          const toggleText = expanded ? 'Show less' : `Show all ${inSub.length}`;
          const toggle = level === 0 ? `<button type="button" class="button button--quiet catalogue__expand" data-expand="${escapeHtml(key)}" hidden>${toggleText}</button>` : '';
          return `<div class="catalogue__subgroup catalogue__subgroup--${level}${collapsed}" data-key="${escapeHtml(key)}"><${tag}>${escapeHtml(key)} <span class="count">${inSub.length}</span></${tag}>${noteHtml}${body}${toggle}</div>`;
        }).join('');
        // Small blocks (an author with one book) sit side by side instead of taking a row each
        return `<div class="catalogue__subgroups">${blocks}</div>`;
      };
      const inGroups = groups.filter(group => items.some(item => item.group === group.key));
      const filteredToOne = state.group !== 'all' && !config.filters;
      if (!config.sectioned || filteredToOne || inGroups.length < 2) {
        return subgrouped(items);
      }
      return inGroups.map(group => {
        const inGroup = items.filter(item => item.group === group.key);
        return `<section class="catalogue__group"><${headingTag}>${escapeHtml(group.label)} <span class="count">${inGroup.length}</span></${headingTag}>${subgrouped(inGroup)}</section>`;
      }).join('');
    }

    function draw() {
      const shown = VIEWS.filter(view => state.tab === 'all' || state.tab === view.key);
      const everything = shown.flatMap(view => config[view.key]);
      const groups = (config.groups || []).filter(group => everything.some(item => item.group === group.key));
      const chips = (config.filters || groups).filter(chip => everything.some(item => chipKey(item) === chip.key));
      if (!chips.some(chip => chip.key === state.group)) {
        state.group = 'all';
      }
      const toneTabs = (config.toneTabs || []).filter(entry => everything.some(item => item.tone === entry.key));
      if (!toneTabs.some(entry => entry.key === state.tone)) {
        state.tone = 'all';
      }
      const inTone = item => state.tone === 'all' || item.tone === state.tone;
      const filtered = view => config[view.key].filter(item => (state.group === 'all' || chipKey(item) === state.group) && inTone(item));
      const toneTab = (key, label, count) => `<button type="button" data-tone="${key}" aria-pressed="${state.tone === key}">${escapeHtml(label)} ${count}</button>`;
      const tab = (key, label, count) => `<button type="button" data-tab="${key}" aria-pressed="${state.tab === key}">${label} ${count}</button>`;
      const chip = (key, label) => `<button type="button" data-group="${escapeHtml(key)}" aria-pressed="${state.group === key}">${escapeHtml(label)}</button>`;
      // With both lists on the page each gets its own heading; a single list needs none
      const lists = shown.length > 1
        ? shown.map(view => `<section class="catalogue__section"><h2>${view.label} <span class="count">${filtered(view).length}</span></h2>${listHtml(filtered(view), groups, 'h3')}</section>`).join('')
        : shown.map(view => listHtml(filtered(view), groups, 'h2')).join('');

      root.innerHTML = `
        ${config.banner ? `<div class="catalogue__banner" role="status">${escapeHtml(config.banner)}</div>` : ''}
        <div class="catalogue__head">
          <div>
            <h1>${escapeHtml(config.title)}</h1>
            <p class="lede">${escapeHtml(config.lede)}</p>
          </div>
          <div class="catalogue__links">${(config.links || []).filter(link => link.href).map(link => externalLink(link.href, link.label, 'button button--quiet')).join('')}</div>
        </div>
        ${config.introHtml || ''}
        ${config.note ? `<div class="catalogue__note"><p>${escapeHtml(config.note)}</p><p class="catalogue__links">${(config.noteLinks || []).map(link => externalLink(link.href, link.label, 'button')).join('')}</p></div>` : ''}
        ${VIEWS.length > 1 ? `<div class="tabs" role="group" aria-label="Show">${tab('all', 'Everything', VIEWS.reduce((sum, view) => sum + config[view.key].length, 0))}${VIEWS.map(view => tab(view.key, view.label, config[view.key].length)).join('')}</div>` : ''}
        ${toneTabs.length > 1 ? `<div class="tabs" role="group" aria-label="Ownership">${toneTab('all', 'All', everything.length)}${toneTabs.map(entry => toneTab(entry.key, entry.label, everything.filter(item => item.tone === entry.key).length)).join('')}</div>` : ''}
        ${chips.length > 1 ? `<div class="chips" role="group" aria-label="Filter">${chip('all', 'All')}${chips.map(entry => chip(entry.key, entry.label)).join('')}</div>` : ''}
        ${lists}`;
      fitSubgroups();
    }

    // A collapsed series clips its grid to the first row; the toggle only shows when a second row exists
    function fitSubgroups() {
      root.querySelectorAll('.catalogue__subgroup--0').forEach(block => {
        const grid = block.querySelector('.item-grid');
        const toggle = block.querySelector('.catalogue__expand');
        if (!grid || !toggle) {
          return;
        }
        grid.style.removeProperty('--row-h');
        const cards = [...grid.children];
        const secondRow = cards.find(card => card.offsetTop > cards[0].offsetTop);
        const expanded = state.expanded.has(block.dataset.key);
        toggle.hidden = !secondRow && !expanded;
        if (!secondRow || expanded) {
          return;
        }
        const rowGap = parseFloat(getComputedStyle(grid).rowGap) || 0;
        grid.style.setProperty('--row-h', `${secondRow.offsetTop - cards[0].offsetTop - rowGap}px`);
      });
    }
    window.addEventListener('resize', fitSubgroups);

    root.addEventListener('click', event => {
      const button = event.target.closest('button[data-tab], button[data-group], button[data-tone], button[data-expand]');
      if (!button) {
        return;
      }
      if (button.dataset.expand) {
        const key = button.dataset.expand;
        if (state.expanded.has(key)) {
          state.expanded.delete(key);
        } else {
          state.expanded.add(key);
        }
      }
      if (button.dataset.tab) {
        state.tab = button.dataset.tab;
      }
      if (button.dataset.group) {
        state.group = button.dataset.group;
      }
      if (button.dataset.tone) {
        state.tone = button.dataset.tone;
      }
      draw();
    });
    draw();
  }

  function legoCatalogue(data) {
    const card = (set, owned) => ({
      name: set.name,
      img: set.img,
      url: set.url,
      meta: /^\d+$/.test(String(set.id)) ? `Set ${set.id}` : '',
      price: owned ? '' : set.price,
      status: owned ? '' : set.status,
      owned,
      orderDate: set.orderDate || set.added || '',
      dateAdded: set.dateAdded || '',
      validated: set.validated || (owned && Boolean(set.orderDate || set.added)),
      group: set.theme
    });
    return {
      title: 'LEGO',
      lede: 'Sets Alec would love, and the ones already built.',
      links: (data.wishlistLists || (data.wishlistUrls || []).map((url, index) => ({ name: `list ${index + 1}`, url })))
        .map(list => ({ label: `${list.name} on LEGO.com`, href: list.url })),
      groups: Object.entries(data.themes).map(([key, theme]) => ({ key, label: plainLabel(theme.label) })),
      sectioned: true,
      wanted: data.wishlist.map(set => card(set, false)),
      owned: data.owned.map(set => card(set, true))
    };
  }

  function zeldaCatalogue(data) {
    return {
      title: 'Zelda',
      lede: 'Collector pieces for the shelf, plus what is already on it.',
      wanted: data.wishlist.map(item => ({
        name: item.name,
        img: item.img,
        url: item.url,
        price: isPrice(item.price) ? item.price : '',
        status: isPrice(item.price) ? '' : item.price,
        orderDate: item.orderDate || '',
        dateAdded: item.dateAdded || '',
        validated: item.validated || false
      })),
      owned: data.owned.map(item => ({
        name: item.name,
        img: item.img,
        url: item.url,
        meta: item.type,
        owned: true,
        orderDate: item.orderDate || '',
        validated: item.validated || false
      }))
    };
  }

  function gamesCatalogue(data) {
    const card = (game, owned) => ({
      name: game.name,
      img: game.img,
      url: game.url,
      meta: game.badge,
      owned,
      group: game.platform,
      cover: true
    });
    return {
      title: 'Video games',
      lede: 'Games on the wishlist, and the library by platform.',
      links: [{ label: 'Open the wishlist on IGDB', href: data.wishlistUrl }],
      note: data.note,
      noteLinks: [...(data.noteLinks || []), ...SITE_CONTENT.index.giftMoney.map(money => ({ label: `Send money with ${money.name}`, href: money.url }))],
      groups: Object.entries(data.platforms).map(([key, platform]) => ({ key, label: plainLabel(platform.label) })),
      sectioned: true,
      wanted: (data.wishlist || []).map(game => card(game, false)),
      owned: data.owned.map(game => card(game, true))
    };
  }

  function expansionsHtml(expansions) {
    if (!Array.isArray(expansions) || expansions.length === 0) {
      return '';
    }
    const rows = expansions.map(expansion => {
      const url = expansion.amazonUrl || (expansion.asin ? `https://www.amazon.co.uk/dp/${expansion.asin}` : '');
      const name = url ? externalLink(url, expansion.name, 'item-card__link') : escapeHtml(expansion.name);
      return `<li>${name}${expansion.owned ? ' <span class="tag tag--owned">Owned</span>' : ''}</li>`;
    }).join('');
    return `<details class="item-card__more"><summary>Expansions (${expansions.length})</summary><ul>${rows}</ul></details>`;
  }

  function boardgamesCatalogue(data) {
    const card = (game, owned) => ({
      name: game.name,
      img: game.img,
      url: game.amazonUrl || (game.asin ? `https://www.amazon.co.uk/dp/${game.asin}` : ''),
      meta: game.publisher || game.category || '',
      owned,
      orderDate: game.orderDate || '',
      dateAdded: game.dateAdded || '',
      validated: game.validated || (owned && Boolean(game.orderDate)),
      extraHtml: expansionsHtml(game.expansions)
    });
    return {
      title: 'Board games',
      lede: 'Card games, co-op and party games for the table.',
      links: [
        { label: 'Open the Amazon wishlist', href: data.amazonWishlistUrl },
        { label: 'Collection on BoardGameGeek', href: data.bggUrl },
        { label: 'Collection on GeekGroup', href: data.geekGroupUrl || 'https://geekgroup.app/users/alectronic0/collection' }
      ],
      wanted: data.wishlist.map(game => card(game, false)),
      owned: data.owned.map(game => card(game, true))
    };
  }

  const BOOK_TYPES = ['Fiction, Fantasy & Sci-fi', 'Manga', 'Cookbooks', 'Non-fiction', 'Computer Science & Business', 'Video games', 'Zelda', 'Misc'];
  const BOOK_LINKS = [['goodreads', 'Goodreads'], ['amazon', 'Amazon'], ['waterstones', 'Waterstones'], ['play', 'Play Books']];

  const BOOK_TONES = [
    { key: 'green', label: '🟢 In print' },
    { key: 'amber', label: '🟠 Ebook only' },
    { key: 'red', label: '🔴 Not owned' },
    { key: 'blue', label: '🔵 Pre-ordered' },
    { key: 'grey', label: '🚫 Don\'t buy' }
  ];

  // The goal is a print copy of everything: green = in print, amber = ebook only, red = not owned
  // A series marked skip in the notes is listed only so nobody buys it
  const isSkipped = (book, notes) => Boolean((notes[book.series] || {}).skip);

  function bookTone(book, notes) {
    if (isSkipped(book, notes)) {
      return { tone: 'grey', toneLabel: '🚫 Please don\'t buy' };
    }
    if (book.preordered) {
      return { tone: 'blue', toneLabel: 'Pre-ordered' };
    }
    if (book.formats.includes('physical')) {
      return { tone: 'green', toneLabel: '✓ In print' };
    }
    if (book.status === 'owned') {
      return { tone: 'amber', toneLabel: 'Ebook only, print needed' };
    }
    return { tone: 'red', toneLabel: 'Not owned' };
  }

  // Shown under a series heading: who wrote it, whether it has finished, and the edition worth buying
  function seriesNoteHtml(series, books, notes) {
    const note = notes[series] || {};
    const authors = [...new Set(books.filter(book => book.series === series).map(book => book.author).filter(Boolean))];
    const status = {
      complete: `✓ Complete${note.volumes ? ` · ${note.volumes} vols` : ''}`,
      ongoing: `⚠ Ongoing${note.volumes ? ` · ${note.volumes} vols so far` : ''}`
    }[note.status];
    const parts = [
      authors.length ? escapeHtml(authors.join(', ')) : '',
      status ? `<span class="tag tag--${note.status}">${escapeHtml(status)}</span>` : '',
      note.edition ? `<span class="tag tag--edition">📕 ${escapeHtml(note.edition)}</span>` : '',
      note.boxSet ? `<span class="tag tag--boxset">📦 ${note.boxSet.url ? externalLink(note.boxSet.url, note.boxSet.name, '') : escapeHtml(note.boxSet.name)}</span>` : '',
      note.note ? escapeHtml(note.note) : ''
    ];
    return parts.filter(Boolean).join(' ');
  }

  // Sections are types; inside, a block per series (or per author for standalone books) in volume order
  function booksCatalogue(data) {
    const authorOf = book => book.author || 'Unknown author';
    const notes = data.seriesNotes || {};
    const inPrint = data.library.filter(book => book.formats.includes('physical')).length;
    const noteCache = new Map();
    const noteFor = series => {
      if (!noteCache.has(series)) {
        noteCache.set(series, seriesNoteHtml(series, data.library, notes));
      }
      return noteCache.get(series);
    };
    const card = book => {
      const tags = [
        ...(book.formats.includes('digital') ? ['📱 Ebook'] : []),
        ...(book.audiobook ? ['🎧 Audiobook'] : [])
      ];
      const links = BOOK_LINKS.filter(([key]) => book.links[key]).map(([key, label]) => externalLink(book.links[key], label, 'item-card__link'));
      return {
        name: book.title,
        img: book.img,
        url: book.links.goodreads || book.links.play || book.links.waterstones || book.links.amazon,
        meta: [book.seriesNo ? `Book ${book.seriesNo}` : '', book.series ? authorOf(book) : ''].filter(Boolean).join(' · '),
        ...bookTone(book, notes),
        tags,
        group: book.type,
        subgroups: [book.series || authorOf(book)],
        subgroupNotes: [book.series ? noteFor(book.series) : ''],
        cover: true,
        extraHtml: links.length ? `<p class="item-card__meta">${links.join(' · ')}</p>` : ''
      };
    };
    return {
      title: 'Books',
      banner: '🚧 Work in progress: this book list is still being synced and checked',
      lede: `${inPrint} of ${data.library.length} books owned in print. Green is on the shelf in print, amber is an ebook that still needs a print copy, red is not owned yet, blue is pre-ordered, grey is please don't buy.`,
      links: [
        { label: 'Amazon wish list', href: data.amazonWishlistUrl },
        { label: 'Waterstones wish list', href: data.waterstonesUrl },
        { label: 'Shelves on Goodreads', href: data.goodreadsUrl }
      ],
      groups: BOOK_TYPES.map(type => ({ key: type, label: type })),
      toneTabs: BOOK_TONES,
      sectioned: true,
      // One list in reading order: the colours already say owned or not, and a series reads 1, 2, 3…
      wanted: data.library.map(card),
      owned: []
    };
  }

  function junkCatalogue(data) {
    return {
      title: plainLabel(data.title) || 'Other ideas',
      lede: 'Loose ideas that do not belong on another list yet.',
      groups: data.categories.map(category => ({ key: category.id, label: plainLabel(category.name) })),
      sectioned: true,
      wanted: data.categories.flatMap(category => (category.items || []).map(item => ({
        name: item.name,
        img: item.img,
        url: item.url,
        meta: item.size ? `${item.theme}, size ${item.size}` : item.theme,
        price: isPrice(item.price) ? item.price : '',
        status: isPrice(item.price) ? '' : item.price,
        orderDate: item.orderDate || '',
        dateAdded: item.dateAdded || '',
        validated: item.validated || false,
        group: category.id
      }))),
      owned: []
    };
  }

  function nintendoCatalogue(data) {
    if (!data) return { title: 'Nintendo & Pokémon', lede: '', groups: [], wanted: [], owned: [] };
    const groups = data.groups || [
      { key: 'pokemon', label: 'Pokémon' },
      { key: 'mario', label: 'Super Mario & Yoshi' },
      { key: 'pikmin', label: 'Pikmin' },
      { key: 'metroid', label: 'Metroid' },
      { key: 'zelda', label: 'The Legend of Zelda' },
      { key: 'other', label: 'Other' }
    ];
    return {
      title: 'Nintendo & Pokémon',
      lede: 'Official merchandise from Nintendo Store UK and Pokémon Center UK.',
      links: [
        { label: 'My Nintendo Store UK', href: 'https://store.nintendo.com/en-gb' },
        { label: 'Pokémon Center UK', href: 'https://www.pokemoncenter.com/en-gb' }
      ],
      groups,
      sectioned: true,
      wanted: (data.wishlist || []).map(item => ({
        name: item.name,
        img: item.img,
        url: item.url,
        meta: item.status || '',
        price: isPrice(item.price) ? item.price : '',
        status: isPrice(item.price) ? '' : item.price,
        orderDate: item.orderDate || '',
        dateAdded: item.dateAdded || '',
        validated: item.validated || false,
        group: item.group || 'other'
      })),
      owned: []
    };
  }

  function healthCatalogue(data) {
    return {
      title: 'Health and gym',
      lede: 'Health trackers and gym kit: what is wanted, and what is already in use.',
      wanted: data.wishlist.map(item => ({ name: item.name, img: item.img, url: item.url, meta: item.status, price: item.price })),
      owned: data.owned.map(item => ({ name: item.name, img: item.img, url: item.url, meta: item.badge, owned: true }))
    };
  }

  function groomingCatalogue(data) {
    const categories = [...new Set(data.items.map(item => item.category))];
    const bullet = text => `<li>${escapeHtml(text)}</li>`;
    return {
      title: data.title,
      lede: data.lede,
      introHtml: `
        <div class="rules">
          <section class="rules__yes"><h2>Scents I like</h2><ul>${data.likes.map(bullet).join('')}</ul></section>
          <section class="rules__no"><h2>Please avoid</h2><ul>${data.avoid.map(bullet).join('')}</ul></section>
        </div>`,
      groups: categories.map(category => ({ key: category, label: category })),
      sectioned: true,
      wanted: data.items.map(item => ({
        name: item.name,
        img: item.img,
        url: item.url,
        meta: [item.brand, item.detail].filter(Boolean).join(', '),
        orderDate: item.orderDate || '',
        dateAdded: item.dateAdded || '',
        validated: item.validated || false,
        group: item.category
      })),
      owned: []
    };
  }

  // { title, lede, links[]?, groups[], items[{name, url, img, meta, price?, group}], owned[]? }
  function plainListCatalogue(data) {
    return {
      title: data.title,
      lede: data.lede,
      links: data.links,
      groups: data.groups,
      sectioned: true,
      wanted: data.items.map(item => ({
        name: item.name,
        img: item.img,
        url: item.url,
        meta: item.meta,
        price: isPrice(item.price) ? item.price : '',
        orderDate: item.orderDate || '',
        dateAdded: item.dateAdded || '',
        validated: item.validated || false,
        group: item.group
      })),
      owned: (data.owned || []).map(item => ({
        name: item.name,
        img: item.img,
        url: item.url,
        meta: item.meta,
        group: item.group,
        owned: true
      }))
    };
  }

  const CATALOGUES = {
    lego: () => legoCatalogue(SITE_CONTENT.lego),
    zelda: () => zeldaCatalogue(SITE_CONTENT.zelda),
    nintendo: () => nintendoCatalogue(SITE_CONTENT.nintendo),
    videogames: () => gamesCatalogue(SITE_CONTENT.videogames),
    boardgames: () => boardgamesCatalogue(SITE_CONTENT.boardgames),
    books: () => booksCatalogue(SITE_CONTENT.books),
    junk: () => junkCatalogue(SITE_CONTENT.junk),
    health: () => healthCatalogue(SITE_CONTENT.health),
    grooming: () => groomingCatalogue(SITE_CONTENT.grooming),
    consumables: () => plainListCatalogue(SITE_CONTENT.consumables),
    warhammer: () => plainListCatalogue(SITE_CONTENT.warhammer)
  };

  const catalogueRoot = document.getElementById('catalogue');
  if (catalogueRoot && CATALOGUES[catalogueRoot.dataset.page]) {
    renderCatalogue(catalogueRoot, CATALOGUES[catalogueRoot.dataset.page]());
  }

  // --- global nav: one row of icon + label links, wrapping on narrow screens ---
  function renderNav(hubs) {
    const siteHeader = document.querySelector('header.site-nav');
    if (!siteHeader) return;
    const currentPath = window.location.pathname.split('/').pop() || 'index.html';
    const links = hubs.map(hub => `<a href="${escapeHtml(hub.href)}"${currentPath === hub.href ? ' aria-current="page"' : ''}>${iconHtml(hub.icon)}<span>${escapeHtml(plainLabel(hub.navTitle || hub.title))}</span></a>`).join('');
    siteHeader.innerHTML = `
      <a href="index.html" class="site-name">gift.alec.today</a>
      <nav aria-label="Lists">${links}</nav>`;
  }
  if (SITE_CONTENT.index) {
    renderNav(SITE_CONTENT.index.collectionHubs);
  }

  // --- index.html ---
  const homeRoot = document.getElementById('home');
  if (homeRoot && SITE_CONTENT.index) {
    const index = SITE_CONTENT.index;
    const sections = index.intro.sections;
    const hubs = index.collectionHubs;

    // Wanted and owned counts come from the same builders the catalogue pages use
    const hubCount = hub => {
      const key = hub.href.replace(/\.html$/, '');
      if (key === 'books') {
        const library = SITE_CONTENT.books.library;
        return [
          library.filter(book => !book.formats.includes('physical')).filter(book => !isSkipped(book, SITE_CONTENT.books.seriesNotes || {})).length,
          library.filter(book => book.status === 'owned').length
        ];
      }
      if (!CATALOGUES[key] || !SITE_CONTENT[key]) {
        return null;
      }
      const config = CATALOGUES[key]();
      return [config.wanted.length, config.owned.length];
    };
    const rule = text => {
      const [head, ...rest] = plainLabel(text).split(' — ');
      return `<li><strong>${escapeHtml(head)}</strong>${escapeHtml(rest.join(' — '))}</li>`;
    };
    const hubCard = (hub, position) => {
      const count = hubCount(hub);
      const owned = count && count[1] > 0 ? ` · <span class="hub-card__owned">${count[1]} owned</span>` : '';
      const numbers = count ? `<span class="hub-card__counts"><span class="hub-card__wanted">${count[0]} wanted</span>${owned}</span>` : '';
      return `<a class="hub-card" href="${escapeHtml(hub.href)}" style="--hue: ${Math.round(position * 360 / hubs.length)}">
        <span class="hub-card__icon" aria-hidden="true">${iconHtml(hub.icon)}</span>
        <span class="hub-card__title">${escapeHtml(plainLabel(hub.title))}</span>
        <span class="hub-card__blurb">${escapeHtml(hub.blurb || hub.notes)}</span>
        ${numbers}</a>`;
    };
    const moneyButton = money => `<a class="money money--${escapeHtml(money.name.toLowerCase())}" href="${escapeHtml(money.url)}" target="_blank" rel="noopener">
        <img src="${escapeHtml(money.logo)}" alt="">
        <span>Send with ${escapeHtml(money.name)}</span></a>`;

    homeRoot.innerHTML = `
      <h1>Welcome to gift.alec.today</h1>
      <p class="lede">${escapeHtml(index.intro.text)}</p>
      <p class="home-warning">${escapeHtml(sections.warning.text)}</p>
      <div class="rules">
        <section class="rules__yes">
          <h2>Good ideas right now</h2>
          <ul>${sections.good.items.map(rule).join('')}</ul>
          <div class="rules__money">${index.giftMoney.map(moneyButton).join('')}</div>
        </section>
        <section class="rules__no">
          <h2>Please don't buy</h2>
          <ul>${sections.dont.items.map(rule).join('')}</ul>
        </section>
      </div>
      <h2>Browse the lists</h2>
      <div class="hub-grid">${hubs.map(hubCard).join('')}</div>`;
  }
  // --- home.html ---
  const houseRoot = document.getElementById('house');
  if (houseRoot && SITE_CONTENT.home) {
    const { intro, note, floors, gardens, jobs, shelving } = SITE_CONTENT.home;
    const rooms = [gardens.front, ...floors.flatMap(floor => floor.rooms), gardens.back];
    const bullets = items => `<ul>${items.map(item => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`;
    const roomList = (title, items) => items.length ? `<h3>${title}</h3>${bullets(items)}` : '';
    const product = item => {
      const picture = item.img
        ? `<img src="${escapeHtml(webUrl(item.img))}" alt="" width="56" height="56" loading="lazy" referrerpolicy="no-referrer">`
        : '<span class="product__blank" aria-hidden="true"></span>';
      const name = item.url ? externalLink(item.url, item.name, 'product__link') : escapeHtml(item.name);
      const details = [item.quantity ? `${item.quantity} of them` : '', item.from, item.id].filter(Boolean).join(' · ');
      return `<li class="product">${picture}<div>${name}${details ? `<span class="product__meta">${escapeHtml(details)}</span>` : ''}</div></li>`;
    };
    // Long lists start closed on phones so the projects stay in reach
    const wideScreen = window.matchMedia('(min-width: 769px)').matches;
    const productList = (title, items = []) => items.length ? `
      <details class="products"${wideScreen ? ' open' : ''}><summary>${escapeHtml(title)} (${items.length})</summary><ul>${items.map(product).join('')}</ul></details>` : '';
    const jobNumber = room => jobs.list.findIndex(job => job.id === room.job) + 1;

    const roomButton = room => {
      const number = jobNumber(room);
      const badge = number ? `<span class="room__job"><span class="visually-hidden">Project </span>${number}</span>` : '';
      return `<button type="button" class="room" data-room="${rooms.indexOf(room)}" aria-pressed="false" aria-controls="room-panel">
        <span class="room__icon" aria-hidden="true">${escapeHtml(room.icon)}</span>
        <span class="room__name">${escapeHtml(room.name)}</span>${badge}</button>`;
    };
    const roomDetails = room => `
      <h2>${escapeHtml(room.name)}</h2>
      <p class="room-panel__now">${escapeHtml(room.now)}</p>
      ${roomList("What's in it", room.has)}
      ${roomList('What it needs', room.needs)}
      ${room.job ? `<a class="room-panel__job" href="#job-${escapeHtml(room.job)}">What the project involves</a>` : ''}`;
    const jobCard = (job, position) => `
      <li class="job" id="job-${escapeHtml(job.id)}">
        <span class="job__number" aria-hidden="true">${position + 1}</span>
        <h3>${escapeHtml(job.name)}</h3>
        <p>${escapeHtml(job.summary)}</p>
        ${bullets(job.involves)}
      </li>`;

    houseRoot.innerHTML = `
      <h1>Around the house</h1>
      <p class="lede">${escapeHtml(intro)}</p>
      <div class="house-tour">
        <div>
          <div class="house">
            <div class="house__garden house__garden--front">${roomButton(gardens.front)}</div>
            <div class="house__roof" aria-hidden="true"></div>
            ${floors.map(floor => `<div class="house__floor" role="group" aria-label="${escapeHtml(floor.name)}">${floor.rooms.map(roomButton).join('')}</div>`).join('')}
            <div class="house__garden house__garden--back">${roomButton(gardens.back)}</div>
          </div>
          <p class="house__note">${escapeHtml(note)}</p>
        </div>
        <section class="room-panel" id="room-panel" aria-live="polite"></section>
      </div>
      <div id="room-products"></div>
      <section>
        <h2>The big projects, in order</h2>
        <p class="lede">${escapeHtml(jobs.intro)}</p>
        <div class="pot">
          <div class="pot__status">
            <strong>${escapeHtml(jobs.status)}</strong>
            <div class="pot__bar" aria-hidden="true"></div>
          </div>
          <a class="money money--monzo" href="${escapeHtml(webUrl(jobs.pot.url))}" target="_blank" rel="noopener">
            <img src="${escapeHtml(jobs.pot.logo)}" alt=""><span>${escapeHtml(jobs.pot.label)}</span></a>
          <p class="pot__note">${escapeHtml(jobs.pot.note)}</p>
        </div>
        <ol class="jobs">${jobs.list.map(jobCard).join('')}</ol>
      </section>
      <section class="shelving">
        <h2>${escapeHtml(shelving.title)}</h2>
        <p>${escapeHtml(shelving.text)}</p>
        <h3>Still needed</h3>
        ${bullets(shelving.needs)}
        <p>${escapeHtml(shelving.ask)} ${externalLink(shelving.link.url, shelving.link.label, 'shelving__link')}</p>
      </section>`;

    const panel = document.getElementById('room-panel');
    const products = document.getElementById('room-products');
    const buttons = [...houseRoot.querySelectorAll('.room')];
    const showRoom = index => {
      buttons.forEach(button => button.setAttribute('aria-pressed', String(Number(button.dataset.room) === index)));
      const room = rooms[index];
      panel.innerHTML = roomDetails(room);
      products.innerHTML = productList(`${room.name}: what I have`, room.kit) + productList(`${room.name}: extras that fit`, room.fits);
    };
    buttons.forEach(button => button.addEventListener('click', () => showRoom(Number(button.dataset.room))));
    showRoom(rooms.findIndex(room => room.job === jobs.list[0].id));
  }

  // --- clothing.html ---
  if (document.getElementById('clothing-philosophy')) {
    const data = SITE_CONTENT.clothing;
    if (data) {
      const setHtml = (id, html) => {
        const el = document.getElementById(id);
        if (el) el.innerHTML = html;
      };
      const setText = (id, text) => {
        const el = document.getElementById(id);
        if (el) el.textContent = text;
      };
      const inventory = data.inventory || [];
      const garmentCount = inventory.reduce((sum, item) => sum + (parseInt(item.qty, 10) || 1), 0);

      if (data.philosophy) setText('clothing-philosophy', data.philosophy);
      setText('clothing-count-items', String(inventory.length));
      setText('clothing-count-garments', String(garmentCount));

      const brandChip = brand => {
        const logo = brand.icon ? `<img src="${escapeHtml(brand.icon)}" alt="" loading="lazy">` : '';
        const text = `<span class="brand-chip__text"><span class="brand-chip__name">${escapeHtml(brand.name)}</span><span class="brand-chip__note">${escapeHtml(brand.notes)}</span></span>`;
        if (!brand.url) return `<span class="brand-chip">${logo}${text}</span>`;
        return `<a class="brand-chip" href="${escapeHtml(webUrl(brand.url))}" target="_blank" rel="noopener">${logo}${text}</a>`;
      };
      setHtml('brands-container', (data.brands || []).map(brandChip).join(''));

      const formatMeasurementCard = m => {
        let displayValue = '—';
        let displayNotes = m.notes || '';
        let isPending = false;

        if (m.type === 'raw') {
          displayValue = m.value;
        } else if (m.type === 'length') {
          if (m.inches != null) {
            displayValue = `${m.inches}"`;
            const cm = Math.round(m.inches * 2.54);
            displayNotes = m.notes ? `${cm} cm • ${m.notes}` : `${cm} cm`;
          } else {
            isPending = true;
          }
        } else if (m.type === 'cm') {
          if (m.cm != null) {
            displayValue = `${m.cm} cm`;
            const inVal = (m.cm / 2.54).toFixed(1);
            displayNotes = m.notes ? `${inVal}" • ${m.notes}` : `${inVal}"`;
          } else {
            isPending = true;
          }
        } else if (m.type === 'length-range') {
          displayValue = `${m.inchesMin} - ${m.inchesMax}"`;
          displayNotes = `${Math.round(m.inchesMin * 2.54)} - ${Math.round(m.inchesMax * 2.54)} cm`;
        } else if (m.type === 'cm-range') {
          displayValue = `${m.cmMin} - ${m.cmMax} cm`;
          displayNotes = `${(m.cmMin / 2.54).toFixed(1)} - ${(m.cmMax / 2.54).toFixed(1)}"`;
        } else if (m.type === 'height-range') {
          const ft = inches => `${Math.floor(inches / 12)}'${inches % 12}"`;
          displayValue = `${ft(m.inchesMin)} - ${ft(m.inchesMax)}`;
          displayNotes = `${Math.round(m.inchesMin * 2.54)} - ${Math.round(m.inchesMax * 2.54)} cm`;
        } else if (m.type === 'weight') {
          displayValue = `${m.kg} kg`;
          const totalLbs = m.kg * 2.20462;
          const stones = Math.floor(totalLbs / 14);
          const lbs = Math.round(totalLbs % 14);
          displayNotes = `${stones} st ${lbs} lbs (${Math.round(totalLbs)} lbs)`;
        }

        const key = m.key ? `<code class="clothing-measure__key">${escapeHtml(m.key)}</code>` : '';
        return `<div class="clothing-measure${isPending ? ' is-pending' : ''}">
          <span class="clothing-measure__label">${escapeHtml(m.label)}${key}</span>
          <span class="clothing-measure__value">${escapeHtml(displayValue)}</span>
          <span class="clothing-measure__note">${escapeHtml(displayNotes)}</span>
        </div>`;
      };
      setHtml('measurements-grid', (data.measurements || []).map(formatMeasurementCard).join(''));

      setHtml('bespoke-measurements-container', (data.bespokeMeasurements || []).map(group => `
        <section class="clothing-group">
          <h3><span>${escapeHtml(group.category)}</span><span class="clothing-group__count">${group.items.length} landmarks</span></h3>
          <div class="clothing-measures">${group.items.map(formatMeasurementCard).join('')}</div>
        </section>`).join(''));

      setHtml('clothing-table-body', (data.sizes || []).map(row => `
        <tr>
          <td>${escapeHtml(row.brand)}</td>
          <td>${escapeHtml(row.item)}</td>
          <td>${escapeHtml(row.color)}</td>
          <td><span class="tag">${escapeHtml(row.size)}</span></td>
          <td>${externalLink(row.url, 'View item ↗', 'tag-link')}</td>
        </tr>`).join(''));

      const categoriesOrder = [
        'Graphic T-Shirts', 'Casual & Basic T-Shirts', 'Button-Up & Resort Shirts', 'Formalwear & Suits',
        'Knitwear & Jumpers', 'Outerwear & Hoodies', 'Trousers', 'Shorts', 'Footwear',
        'Loungewear & Pyjamas', 'Underwear', 'Socks', 'Accessories (Belts)', 'Accessories (Ties)', 'Accessories (Cufflinks)'
      ];
      const matchCategory = category => categoriesOrder.find(c => c === category || category.startsWith(c) || c.startsWith(category)) || 'Other';
      const groups = {};
      inventory.forEach(item => {
        const category = matchCategory(item.category || item.type || 'Other');
        groups[category] = [...(groups[category] || []), item];
      });
      const order = [...categoriesOrder, ...Object.keys(groups).filter(c => !categoriesOrder.includes(c))];

      const countLabel = items => {
        const garments = items.reduce((sum, item) => sum + (parseInt(item.qty, 10) || 1), 0);
        if (garments === items.length) return `${items.length} ${items.length === 1 ? 'item' : 'items'}`;
        return `${items.length} ${items.length === 1 ? 'entry' : 'entries'} (${garments} physical)`;
      };

      const inventoryCard = item => {
        const breakdown = (item.breakdown || []).map(line => {
          const [, count = '', desc = line] = line.match(/^(\[x\d+\])\s*(.*)$/) || [];
          return `<li><span class="clothing-count">${escapeHtml(count)}</span> ${escapeHtml(desc)}</li>`;
        }).join('');
        const design = !breakdown && item.design && item.design !== item.name
          ? `<p class="item-card__meta">${escapeHtml(item.design)}</p>`
          : '';
        return itemCard({
          name: item.name,
          img: item.img,
          url: item.url,
          price: item.price,
          meta: [item.brand, item.color || item.colour].filter(Boolean).join(' · '),
          tags: [item.size && item.size !== 'N/A' ? `Size ${item.size}` : '', item.qty > 1 ? `×${item.qty}` : '', item.condition].filter(Boolean),
          extraHtml: (breakdown ? `<ul class="clothing-breakdown">${breakdown}</ul>` : '') + design
        });
      };

      setHtml('inventory-categories-container', order.filter(c => groups[c]).map(category => `
        <section class="clothing-group">
          <h3><span>${escapeHtml(plainLabel(category))}</span><span class="clothing-group__count">${escapeHtml(countLabel(groups[category]))}</span></h3>
          <div class="item-grid">${groups[category].map(inventoryCard).join('')}</div>
        </section>`).join(''));
    }
  }

  // --- misc.html ---
  if (document.getElementById('misc-title')) {
    const data = SITE_CONTENT.misc;
    if (data) {
      
        if (data.title) document.getElementById('misc-title').textContent = data.title;
        if (data.subtitle) document.getElementById('misc-subtitle').textContent = data.subtitle;
      
        // Logo-chip rows for stores and subscriptions
        const chip = (item) => `
            <a href="${escapeHtml(webUrl(item.url))}" target="_blank" rel="noopener" class="horizontal-card">
              ${item.icon ? `<img src="${escapeHtml(item.icon)}" alt="">` : ''}
              <span>${escapeHtml(item.name)}</span>
            </a>
          `;
        const renderChips = (id, items) => {
          const grid = document.getElementById(id);
          if (grid && items) grid.innerHTML = items.map(chip).join('');
        };
        renderChips('tech-merch-grid', data.techMerch);
        renderChips('household-grid', data.householdBrands);

        // Subscriptions grouped by category, same chip rows
        const subsContainer = document.getElementById('subscriptions-list-group');
        if (subsContainer && data.subscriptions) {
          const categories = {};
          data.subscriptions.forEach(item => {
            const cat = item.category || 'Other';
            if (!categories[cat]) categories[cat] = [];
            categories[cat].push(item);
          });

          subsContainer.innerHTML = Object.entries(categories).map(([categoryName, items]) => `
            <h3>${escapeHtml(categoryName)}</h3>
            <div class="horizontal-card-grid">
              ${items.map(chip).join('')}
            </div>
          `).join('');
        }
    }
  }
});
