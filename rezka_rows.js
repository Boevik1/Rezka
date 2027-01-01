(function () {
    'use strict';

    if (window.hdrezka_rows_plugin) return;
    window.hdrezka_rows_plugin = true;

    var ROWS = [
        { name: 'hdrezka_watching', title: 'HDrezka: Сейчас смотрят', url: '/?filter=watching', index: 1 },
        { name: 'hdrezka_popular', title: 'HDrezka: Популярное', url: '/?filter=popular', index: 2 },
        { name: 'hdrezka_last', title: 'HDrezka: Новинки', url: '/?filter=last', index: 3 }
    ];

    var MIRRORS = ['https://hdrezka.ag', 'https://hdrezka.cm', 'https://hdrezka.co', 'https://rezka.ag'];

    var PROXIES = [
        { prefix: 'https://api.allorigins.win/raw?url=', encode: true },
        { prefix: 'https://corsproxy.io/?', encode: true },
        { prefix: 'https://api.codetabs.com/v1/proxy?quest=', encode: true },
        { prefix: '', encode: false }
    ];

    var TIMEOUT = 8000;            // таймаут одного запроса
    var UI_WAIT = 12000;           // сколько главная ждет строку
    var CACHE_TIME = 180 * 60000;  // 3 часа
    var LIMIT = 20;
    var THREADS = 5;

    var waiting = {};
    var lastGood = null;

    function log(message) {
        if (window.console && console.log) console.log('HDrezka rows: ' + message);
    }

    function request(url, success, fail) {
        var xhr = new XMLHttpRequest();
        var done = false;
        var timer;

        function finish(ok) {
            if (done) return;
            done = true;
            clearTimeout(timer);
            if (ok) success(xhr.responseText);
            else {
                try { xhr.abort(); } catch (e) {}
                fail();
            }
        }

        timer = setTimeout(function () { finish(false); }, TIMEOUT);

        try {
            xhr.open('GET', url, true);
            xhr.onreadystatechange = function () {
                if (xhr.readyState !== 4) return;
                finish(xhr.status >= 200 && xhr.status < 300 && !!xhr.responseText);
            };
            xhr.onerror = function () { finish(false); };
            xhr.send();
        } catch (e) {
            finish(false);
        }
    }

    function text(element) {
        return element ? (element.textContent || '').replace(/\s+/g, ' ').trim() : '';
    }

    function parseHtml(html) {
        var items = [];
        var doc, nodes, i, node, link, details, cat, info, year, title, type;

        if (!html || html.indexOf('b-content__inline_item') === -1) return items;

        try {
            doc = new DOMParser().parseFromString(html, 'text/html');
        } catch (e) {
            return items;
        }

        nodes = doc.querySelectorAll('.b-content__inline_item');

        for (i = 0; i < nodes.length && items.length < LIMIT; i++) {
            node = nodes[i];
            link = node.querySelector('.b-content__inline_item-link a');
            title = text(link).split(' / ')[0];
            if (!title) continue;

            details = node.querySelector('.b-content__inline_item-link div');
            year = text(details).match(/(19|20)\d{2}/);
            cat = node.querySelector('span.cat');
            info = text(node.querySelector('.info'));

            type = 'movie';
            if ((cat && /(^|\s)series(\s|$)/.test(cat.className)) || /сезон|сери[яий]/i.test(info)) type = 'tv';

            items.push({ title: title, year: year ? year[0] : '', type: type });
        }

        return items;
    }

    function buildAttempts(path) {
        var list = [];
        var m, p, target;

        for (m = 0; m < MIRRORS.length; m++) {
            for (p = 0; p < PROXIES.length; p++) {
                target = MIRRORS[m] + path;
                list.push({
                    id: m + ':' + p,
                    url: PROXIES[p].prefix + (PROXIES[p].encode ? encodeURIComponent(target) : target)
                });
            }
        }

        // сначала пробуем связку, которая сработала в прошлый раз
        if (lastGood) {
            list.sort(function (a, b) {
                return (b.id === lastGood ? 1 : 0) - (a.id === lastGood ? 1 : 0);
            });
        }

        return list;
    }

    function loadHdrezka(path, callback) {
        var attempts = buildAttempts(path);
        var position = 0;

        function next() {
            var attempt = attempts[position++];
            if (!attempt) return callback([]);

            function retry() {
                log('не удалось: ' + attempt.url);
                next();
            }

            request(attempt.url, function (html) {
                var items = parseHtml(html);
                if (!items.length) return retry();

                lastGood = attempt.id;
                Lampa.Storage.set('hdrezka_rows_route', attempt.id);
                callback(items);
            }, retry);
        }

        next();
    }

    function tmdbSearch(method, query, yearParam, callback) {
        var path = 'search/' + method +
            '?api_key=' + Lampa.TMDB.key() +
            '&language=ru&query=' + encodeURIComponent(query) +
            (yearParam || '');

        request(Lampa.TMDB.api(path), function (response) {
            var json;
            try { json = JSON.parse(response); } catch (e) {}
            callback(json && json.results ? json.results : []);
        }, function () {
            callback([]);
        });
    }

    function normalize(value) {
        return String(value || '').toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я0-9]/g, '');
    }

    function sameTitle(card, title) {
        var wanted = normalize(title);
        return normalize(card.title || card.name) === wanted ||
            normalize(card.original_title || card.original_name) === wanted;
    }

    function cardYear(card) {
        return parseInt(String(card.release_date || card.first_air_date || '').slice(0, 4), 10);
    }

    function pick(results, item) {
        var i;
        for (i = 0; i < results.length; i++) {
            if (sameTitle(results[i], item.title)) return results[i];
        }
        return results[0];
    }

    function prepare(card, type) {
        card.media_type = type;
        card.source = 'tmdb';
        return card;
    }

    function findCard(item, callback) {
        var yearParam = '';

        if (item.year) {
            yearParam = (item.type === 'tv' ? '&first_air_date_year=' : '&year=') + item.year;
        }

        tmdbSearch(item.type, item.title, yearParam, function (results) {
            if (results.length) return callback(prepare(pick(results, item), item.type));

            tmdbSearch('multi', item.title, '', function (found) {
                var suitable = [];
                var i, card, year, closeYear;

                for (i = 0; i < found.length; i++) {
                    card = found[i];
                    if (card.media_type !== 'movie' && card.media_type !== 'tv') continue;

                    year = cardYear(card);
                    closeYear = item.year && year && Math.abs(year - item.year) <= 1;

                    // без года в запросе берем только правдоподобные совпадения
                    if (closeYear || (!item.year && sameTitle(card, item.title))) suitable.push(card);
                }

                card = suitable.length ? pick(suitable, item) : null;
                callback(card ? prepare(card, card.media_type) : null);
            });
        });
    }

    function matchAll(items, callback) {
        var found = [];
        var started = 0;
        var finished = 0;

        function complete() {
            var result = [];
            var used = {};
            var i, card, key;

            for (i = 0; i < found.length; i++) {
                card = found[i];
                if (!card) continue;
                key = card.media_type + '_' + card.id;
                if (used[key]) continue;
                used[key] = true;
                result.push(card);
            }

            callback(result);
        }

        function next() {
            if (started >= items.length) return;
            var current = started++;

            findCard(items[current], function (card) {
                found[current] = card;
                finished++;
                if (finished === items.length) complete();
                else next();
            });
        }

        if (!items.length) return callback([]);

        var i;
        for (i = 0; i < Math.min(THREADS, items.length); i++) next();
    }

    function readCache(row) {
        var cache = Lampa.Storage.get(row.name + '_cache', '{}');

        if (typeof cache === 'string') {
            try { cache = JSON.parse(cache); } catch (e) { cache = null; }
        }

        return cache && cache.results && cache.results.length ? cache : null;
    }

    function copy(list) {
        // Lampa может дописывать поля в карточки, поэтому отдаем копию
        return JSON.parse(JSON.stringify(list));
    }

    function loadRow(row, callback) {
        var cache = readCache(row);

        if (cache && Date.now() - cache.time < CACHE_TIME) return callback(copy(cache.results));

        var answered = false;
        var timer = setTimeout(function () {
            answer(cache ? cache.results : []);
        }, UI_WAIT);

        function answer(results) {
            if (answered) return;
            answered = true;
            clearTimeout(timer);
            callback(copy(results));
        }

        function done(results) {
            if (answered && !cache && results.length && Lampa.Noty) {
                Lampa.Noty.show(row.title + ': загружено, откройте главную заново');
            }
            answer(results.length ? results : (cache ? cache.results : []));
        }

        // если строка уже грузится, просто ждем тот же результат
        if (waiting[row.name]) return waiting[row.name].push(done);
        waiting[row.name] = [done];

        function finish(results) {
            var list = waiting[row.name];
            var i;

            delete waiting[row.name];

            if (results.length) {
                Lampa.Storage.set(row.name + '_cache', { time: Date.now(), results: results });
            }

            for (i = 0; i < list.length; i++) list[i](results);
        }

        loadHdrezka(row.url, function (items) {
            matchAll(items, finish);
        });
    }

    function addRow(row) {
        Lampa.ContentRows.add({
            name: row.name,
            title: row.title,
            index: row.index,
            screen: ['main'],
            call: function () {
                return function (callback) {
                    try {
                        loadRow(row, function (results) {
                            callback({ title: row.title, results: results });
                        });
                    } catch (e) {
                        log(e.message);
                        callback({ title: row.title, results: [] });
                    }
                };
            }
        });
    }

    function init() {
        var i;

        if (!Lampa.ContentRows || !Lampa.ContentRows.add) {
            log('эта версия ByLampa не поддерживает Lampa.ContentRows');
            if (Lampa.Noty) Lampa.Noty.show('HDrezka: обновите ByLampa, нужна поддержка ContentRows');
            return;
        }

        lastGood = Lampa.Storage.get('hdrezka_rows_route', '') || null;
        if (lastGood !== null) lastGood = String(lastGood);

        for (i = 0; i < ROWS.length; i++) addRow(ROWS[i]);
    }

    if (window.appready) init();
    else {
        Lampa.Listener.follow('app', function (event) {
            if (event.type === 'ready') init();
        });
    }
})();
