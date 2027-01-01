(function () {
    'use strict';

    if (window.hdrezka_rows_plugin) return;
    window.hdrezka_rows_plugin = true;

    var ROWS = [
        { name: 'hdrezka_watching', title: 'HDrezka: Сейчас смотрят', url: '/?filter=watching', index: 1 },
        { name: 'hdrezka_popular', title: 'HDrezka: Популярное', url: '/?filter=popular', index: 2 },
        { name: 'hdrezka_last', title: 'HDrezka: Новинки', url: '/?filter=last', index: 3 }
    ];

    var MIRRORS = [
        'https://hdrezka.ag', 'https://hdrezka.cm', 'https://hdrezka.co',
        'https://rezka.ag', 'https://hdrezka.me', 'https://rezka.fi'
    ];

    var PROXIES = [
        { prefix: '', encode: false, native: true },
        { prefix: 'https://api.allorigins.win/raw?url=', encode: true },
        { prefix: 'https://api.codetabs.com/v1/proxy?quest=', encode: true },
        { prefix: 'https://corsproxy.io/?', encode: true },
        { prefix: 'https://thingproxy.freeboard.io/fetch/', encode: false },
        { prefix: '', encode: false }
    ];

    var TIMEOUT = 8000;            // таймаут одного запроса
    var UI_WAIT = 12000;           // сколько главная ждет строку
    var CACHE_TIME = 180 * 60000;  // 3 часа
    var LIMIT = 36;
    var THREADS = 12;
    var SOURCE = 'hdrezka';        // источник для экрана "Еще"
    var PAGE_LIMIT = 60;           // все карточки одной страницы сайта
    var PARALLEL = 4;              // сколько адресов проверять одновременно
    var SITE_WAIT = 25000;         // сколько всего ждать сайт
    var MATCH_WAIT = 20000;        // сколько всего ждать TMDB
    var MAX_PAGES = 50;            // если сайт не показал число страниц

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
                var status = 0;
                try { status = xhr.status; } catch (e) {}
                try { xhr.abort(); } catch (e) {}
                fail(status && status !== 200 ? 'ошибка ' + status : 'нет ответа: блокировка, CORS или таймаут');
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

    function fetchPage(attempt, success, fail) {
        if (!attempt.native) return request(attempt.url, success, fail);

        var done = false;
        var timer;

        function finish(html) {
            if (done) return;
            done = true;
            clearTimeout(timer);
            if (typeof html === 'string' && html) success(html);
            else fail('нет ответа через сеть приложения');
        }

        timer = setTimeout(function () { finish(''); }, TIMEOUT);

        try {
            var network = new Lampa.Reguest();
            if (!network.native) return finish('');
            network.timeout(TIMEOUT);
            network.native(attempt.url, finish, function () { finish(''); }, false, { dataType: 'text' });
        } catch (e) {
            finish('');
        }
    }

    function text(element) {
        return element ? (element.textContent || '').replace(/\s+/g, ' ').trim() : '';
    }

    function parseHtml(html, limit) {
        var items = [];
        var doc, nodes, i, node, link, details, cat, info, year, title, type;

        if (!html || html.indexOf('b-content__inline_item') === -1) return items;

        try {
            doc = new DOMParser().parseFromString(html, 'text/html');
        } catch (e) {
            return items;
        }

        nodes = doc.querySelectorAll('.b-content__inline_item');

        for (i = 0; i < nodes.length && items.length < (limit || LIMIT); i++) {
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

    function customMirror() {
        var value = String(Lampa.Storage.get('hdrezka_rows_mirror', '') || '').trim();
        if (!value) return '';
        if (!/^https?:\/\//i.test(value)) value = 'https://' + value;
        var origin = value.match(/^https?:\/\/[^\/?#\s]+/i);
        return origin ? origin[0] : '';
    }

    function buildAttempts(path) {
        var own = customMirror();
        var mirrors = own ? [own].concat(MIRRORS) : MIRRORS;
        var list = [];
        var m, p, target;

        for (m = 0; m < mirrors.length; m++) {
            for (p = 0; p < PROXIES.length; p++) {
                target = mirrors[m] + path;
                list.push({
                    id: mirrors[m] + '|' + p,
                    mirror: mirrors[m],
                    via: PROXIES[p].native ? 'приложение' : (PROXIES[p].prefix ? PROXIES[p].prefix.split('/')[2] : 'напрямую'),
                    native: !!PROXIES[p].native,
                    url: PROXIES[p].prefix + (PROXIES[p].encode ? encodeURIComponent(target) : target)
                });
            }
        }

        // сначала пробуем связку, которая сработала в прошлый раз
        if (lastGood && (!own || lastGood.indexOf(own + '|') === 0)) {
            list.sort(function (a, b) {
                return (b.id === lastGood ? 1 : 0) - (a.id === lastGood ? 1 : 0);
            });
        }

        return list;
    }

    function loadHdrezka(path, callback, report, limit) {
        var attempts = buildAttempts(path);
        var position = 0;

        var active = 0;
        var done = false;
        var deadline = setTimeout(function () { finish([], ''); }, SITE_WAIT);

        function finish(items, html) {
            if (done) return;
            done = true;
            clearTimeout(deadline);
            callback(items, html);
        }

        function next() {
            if (done) return;

            var attempt = attempts[position++];
            if (!attempt) {
                if (!active) finish([], '');
                return;
            }

            active++;

            function retry(reason) {
                active--;
                log('не удалось: ' + attempt.url + ' (' + reason + ')');
                if (report) report.push({ title: attempt.mirror.replace('https://', ''), subtitle: attempt.via + ': ' + reason });
                next();
            }

            fetchPage(attempt, function (html) {
                var items = parseHtml(html, limit);
                if (!items.length) return retry('ответ есть, но карточек нет (заглушка или капча)');
                if (done) return;

                lastGood = attempt.id;
                Lampa.Storage.set('hdrezka_rows_route', attempt.id);
                finish(items, html);
            }, retry);
        }

        for (var i = 0; i < PARALLEL; i++) next();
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

    var MEMORY = 'hdrezka_rows_cards';
    var MEMORY_SIZE = 400;
    var memory;

    function remembered() {
        if (memory) return memory;
        memory = Lampa.Storage.get(MEMORY, '{}');
        if (typeof memory === 'string') {
            try { memory = JSON.parse(memory); } catch (e) { memory = {}; }
        }
        return memory = memory || {};
    }

    function itemKey(item) {
        return item.type + '|' + item.year + '|' + normalize(item.title);
    }

    function saveMemory() {
        var keys = Object.keys(remembered());
        while (keys.length > MEMORY_SIZE) delete memory[keys.shift()];
        Lampa.Storage.set(MEMORY, memory);
    }

    // уже найденные фильмы не ищем в TMDB повторно
    function findCard(item, callback) {
        var key = itemKey(item);
        var known = remembered()[key];

        if (known) return callback(copy([known])[0]);

        searchCard(item, function (card) {
            if (card) remembered()[key] = card;
            callback(card);
        });
    }

    function searchCard(item, callback) {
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
        var completed = false;
        var deadline;

        function complete() {
            if (completed) return;
            completed = true;
            clearTimeout(deadline);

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

            saveMemory();
            callback(result);
        }

        function next() {
            if (completed || started >= items.length) return;
            var current = started++;

            findCard(items[current], function (card) {
                found[current] = card;
                finished++;
                if (finished === items.length) complete();
                else next();
            });
        }

        if (!items.length) return callback([]);

        deadline = setTimeout(complete, MATCH_WAIT);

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

    function fetchRow(row, done) {
        // если строка уже грузится, ждем тот же результат
        if (waiting[row.name]) return waiting[row.name].push(done);
        waiting[row.name] = [done];

        loadHdrezka(row.url, function (items) {
            matchAll(items, function (results) {
                var list = waiting[row.name];
                var i;

                delete waiting[row.name];

                if (results.length) {
                    Lampa.Storage.set(row.name + '_cache', { time: Date.now(), results: results });
                }

                for (i = 0; i < list.length; i++) list[i](results, items.length);
            });
        });
    }

    function loadRow(row, callback) {
        var cache = readCache(row);

        // сохраненный список показываем сразу, устаревший обновляем в фоне
        if (cache) {
            callback(copy(cache.results));
            if (Date.now() - cache.time >= CACHE_TIME) fetchRow(row, function () {});
            return;
        }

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

        fetchRow(row, function (results) {
            if (answered && !cache && results.length) notify(row.title + ': загружено, откройте главную заново');
            else if (!results.length && !cache) notify(row.title + ': не удалось загрузить');
            answer(results.length ? results : (cache ? cache.results : []));
        });
    }

    function countPages(html) {
        var pattern = /\/page\/(\d+)\//g;
        var max = 0;
        var found;

        while ((found = pattern.exec(html))) max = Math.max(max, parseInt(found[1], 10));

        return max > 1 ? max : MAX_PAGES;
    }

    // постраничная загрузка для кнопки "Еще" и прокрутки вниз
    function listPage(params, success, fail) {
        var page = parseInt(params.page, 10) || 1;
        var url = String(params.url || ROWS[0].url);
        var path = page > 1 ? '/page/' + page + url : url;
        var i, cache;

        // первая страница: сразу показываем то, что уже загружено на главной
        if (page === 1) {
            for (i = 0; i < ROWS.length; i++) {
                if (ROWS[i].url === url) cache = readCache(ROWS[i]);
            }
            if (cache) return success({ results: copy(cache.results), page: 1, total_pages: MAX_PAGES });
        }

        function stop(reason) {
            notify('HDrezka, стр. ' + page + ': ' + reason);
            if (fail) fail();
        }

        notify('HDrezka: гружу страницу ' + page);

        loadHdrezka(path, function (items, html) {
            if (!items.length) return stop('сайт не ответил');

            matchAll(items, function (results) {
                if (!results.length) return stop('TMDB ничего не нашел');

                success({ results: copy(results), page: page, total_pages: countPages(html) });
            });
        }, null, PAGE_LIMIT);
    }

    function position(row) {
        var value = parseInt(Lampa.Storage.get(row.name + '_pos', row.index + 1), 10);
        return value > 0 ? value - 1 : row.index;
    }

    function rowData(row, results) {
        var data = { title: row.title, results: results };

        if (results.length && Lampa.Api && Lampa.Api.sources) {
            data.source = SOURCE;
            data.url = row.url;
            data.total_pages = MAX_PAGES;
        }

        return data;
    }

    function notify(message) {
        if (Lampa.Noty) Lampa.Noty.show(message);
    }

    function isEnabled(row) {
        var value = Lampa.Storage.get(row.name + '_on', true);
        return value !== false && value !== 'false';
    }

    function addRow(row) {
        Lampa.ContentRows.add({
            name: row.name,
            title: row.title,
            index: position(row),
            screen: ['main'],
            call: function () {
                if (!isEnabled(row)) return;

                return function (callback) {
                    try {
                        loadRow(row, function (results) {
                            callback(rowData(row, results));
                        });
                    } catch (e) {
                        log(e.message);
                        callback({ title: row.title, results: [] });
                    }
                };
            }
        });
    }

    function showReport(report) {
        var controller = Lampa.Controller.enabled().name;

        function close() {
            Lampa.Controller.toggle(controller);
        }

        Lampa.Select.show({
            title: 'HDrezka: что ответили адреса',
            items: report,
            onSelect: close,
            onBack: close
        });
    }

    function checkRows() {
        var enabled = ROWS.filter(isEnabled);
        var report = [];

        if (!enabled.length) return notify('HDrezka: все категории выключены');

        notify('HDrezka: проверяю, дождитесь результата (до нескольких минут)');

        loadHdrezka(enabled[0].url, function (items) {
            if (!items.length) return showReport(report);

            enabled.forEach(function (row) {
                fetchRow(row, function (results, parsed) {
                    if (results.length) notify(row.title + ': готово, карточек ' + results.length);
                    else if (parsed) notify(row.title + ': сайт ответил, но TMDB ничего не нашел');
                    else notify(row.title + ': не удалось загрузить');
                });
            });
        }, report);
    }

    function addSettings() {
        if (!Lampa.SettingsApi) return;

        Lampa.SettingsApi.addComponent({
            component: 'hdrezka_rows',
            name: 'HDrezka',
            icon: '<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><path d="M3 5h18v3H3zm0 6h18v3H3zm0 6h18v3H3z"/></svg>'
        });

        function addToggle(row) {
            Lampa.SettingsApi.addParam({
                component: 'hdrezka_rows',
                param: { name: row.name + '_on', type: 'trigger', 'default': true },
                field: { name: row.title, description: 'Изменение применится при следующем открытии главной' }
            });
        }

        function addPosition(row) {
            var values = {};
            for (var n = 1; n <= 30; n++) values[n] = String(n);

            Lampa.SettingsApi.addParam({
                component: 'hdrezka_rows',
                param: { name: row.name + '_pos', type: 'select', values: values, 'default': String(row.index + 1) },
                field: { name: row.title + ': место на главной', description: '1 - самый верх. Применится после перезапуска приложения' }
            });
        }

        for (var i = 0; i < ROWS.length; i++) {
            addToggle(ROWS[i]);
            addPosition(ROWS[i]);
        }

        Lampa.SettingsApi.addParam({
            component: 'hdrezka_rows',
            param: { name: 'hdrezka_rows_mirror', type: 'input', values: '', placeholder: 'https://адрес-зеркала', 'default': '' },
            field: { name: 'Свое зеркало HDrezka', description: 'Проверяется первым. Оставьте пустым, чтобы использовать встроенный список' },
            onChange: function () { lastGood = null; }
        });

        Lampa.SettingsApi.addParam({
            component: 'hdrezka_rows',
            param: { name: 'hdrezka_rows_check', type: 'button' },
            field: { name: 'Проверить и загрузить подборки', description: 'Показывает, отвечают ли зеркала HDrezka' },
            onChange: checkRows
        });
    }

    function init() {
        var i;

        addSettings();

        if (!Lampa.ContentRows || !Lampa.ContentRows.add) {
            log('эта версия ByLampa не поддерживает Lampa.ContentRows');
            notify('HDrezka: обновите ByLampa, нужна поддержка ContentRows');
            return;
        }

        lastGood = String(Lampa.Storage.get('hdrezka_rows_route', '') || '') || null;

        if (Lampa.Api && Lampa.Api.sources) Lampa.Api.sources[SOURCE] = { list: listPage };

        // строки добавляются по возрастанию места, чтобы не сдвигали друг друга
        var sorted = ROWS.slice().sort(function (a, b) { return position(a) - position(b); });
        for (i = 0; i < sorted.length; i++) addRow(sorted[i]);

        notify('HDrezka: плагин v7 загружен');
    }

    if (window.appready) init();
    else {
        Lampa.Listener.follow('app', function (event) {
            if (event.type === 'ready') init();
        });
    }
})();
