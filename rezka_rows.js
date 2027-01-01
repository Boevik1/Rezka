(function () {
    'use strict';

    var CONFIG = {
        mirror: 'https://hdrezka.ag', // Актуальное рабочее зеркало HDrezka
        proxy: '', // Указать, если зеркало не грузится напрямую (например: 'https://твой-воркер.workers.dev/?url=')
        cacheMinutes: 180, // Кэш подборок (3 часа)
        rows: [
            { name: 'hdrezka_watching', title: 'HDrezka: Сейчас смотрят', filter: 'watching', index: 1 },
            { name: 'hdrezka_popular', title: 'HDrezka: Популярное', filter: 'popular', index: 2 },
            { name: 'hdrezka_last', title: 'HDrezka: Новинки', filter: 'last', index: 3 }
        ]
    };

    function buildUrl(filter) {
        var target = CONFIG.mirror.replace(/\/+$/, '') + '/?filter=' + filter;
        return CONFIG.proxy ? CONFIG.proxy + encodeURIComponent(target) : target;
    }

    function parseRezkaHtml(html) {
        var parser = new DOMParser();
        var doc = parser.parseFromString(html, 'text/html');
        var nodes = doc.querySelectorAll('.b-content__inline_item');
        var items = [];

        for (var i = 0; i < nodes.length && items.length < 20; i++) {
            var el = nodes[i];
            var link = el.querySelector('.b-content__inline_item-link a');
            var info = el.querySelector('.b-content__inline_item-link div');
            var cat = el.querySelector('span.cat');
            var badge = el.querySelector('.b-content__inline_item-cover .info');

            if (!link) continue;

            var title = link.textContent.trim();
            var infoText = info ? info.textContent.trim() : '';
            var badgeText = badge ? badge.textContent.toLowerCase() : '';
            var yearMatch = infoText.match(/^(\d{4})/);
            var year = yearMatch ? yearMatch[1] : '';

            var isSeries = (cat && (cat.classList.contains('series') || cat.classList.contains('animation'))) ||
                badgeText.indexOf('сезон') !== -1 ||
                badgeText.indexOf('серия') !== -1;

            items.push({
                title: title,
                year: year,
                type: isSeries ? 'tv' : 'movie'
            });
        }
        return items;
    }

    function searchTmdb(item, done) {
        var network = new Lampa.Reguest();
        var endpoint = item.type === 'tv' ? 'search/tv' : 'search/movie';
        var yearParam = item.type === 'tv' ? '&first_air_date_year=' : '&year=';
        var url = Lampa.TMDB.api(
            endpoint +
            '?api_key=' + Lampa.TMDB.key() +
            '&language=ru&query=' + encodeURIComponent(item.title) +
            (item.year ? yearParam + item.year : '')
        );

        network.silent(url, function (json) {
            if (json && json.results && json.results.length) {
                var card = json.results[0];
                card.media_type = item.type;
                done(card);
            } else {
                var fallbackUrl = Lampa.TMDB.api(
                    'search/multi?api_key=' + Lampa.TMDB.key() +
                    '&language=ru&query=' + encodeURIComponent(item.title)
                );
                network.silent(fallbackUrl, function (fbJson) {
                    if (fbJson && fbJson.results && fbJson.results.length) {
                        var valid = fbJson.results.filter(function (r) {
                            return r.media_type === 'movie' || r.media_type === 'tv';
                        });
                        done(valid.length ? valid[0] : null);
                    } else {
                        done(null);
                    }
                }, function () {
                    done(null);
                });
            }
        }, function () {
            done(null);
        });
    }

    function resolveAllTmdb(items, callback) {
        if (!items.length) return callback([]);
        var results = new Array(items.length);
        var completed = 0;

        items.forEach(function (item, idx) {
            searchTmdb(item, function (card) {
                results[idx] = card;
                completed++;
                if (completed === items.length) {
                    callback(results.filter(function (c) { return Boolean(c); }));
                }
            });
        });
    }

    function getCached(key) {
        var cached = Lampa.Storage.get(key, '');
        if (cached && cached.time && cached.results && cached.results.length) {
            if (Date.now() - cached.time < CONFIG.cacheMinutes * 60 * 1000) {
                return cached.results;
            }
        }
        return null;
    }

    function setCached(key, results) {
        if (results && results.length) {
            Lampa.Storage.set(key, {
                time: Date.now(),
                results: results
            });
        }
    }

    function loadRowData(rowCfg, onComplete) {
        var cacheKey = 'rezka_cat_' + rowCfg.filter;
        var cached = getCached(cacheKey);
        if (cached) {
            return onComplete({
                results: cached,
                title: rowCfg.title
            });
        }

        var network = new Lampa.Reguest();
        network.silent(buildUrl(rowCfg.filter), function (html) {
            var parsed = parseRezkaHtml(html);
            resolveAllTmdb(parsed, function (cards) {
                setCached(cacheKey, cards);
                onComplete({
                    results: cards,
                    title: rowCfg.title
                });
            });
        }, function () {
            onComplete({
                results: [],
                title: rowCfg.title
            });
        }, false, { dataType: 'text' });
    }

    function startPlugin() {
        if (window.hdrezka_catalog_plugin) return;
        window.hdrezka_catalog_plugin = true;

        if (!Lampa.ContentRows || !Lampa.ContentRows.add) return;

        CONFIG.rows.forEach(function (rowCfg) {
            Lampa.ContentRows.add({
                name: rowCfg.name,
                title: rowCfg.title,
                index: rowCfg.index,
                screen: ['main'],
                call: function () {
                    return function (call) {
                        loadRowData(rowCfg, call);
                    };
                }
            });
        });
    }

    if (window.appready) {
        startPlugin();
    } else {
        Lampa.Listener.follow('app', function (e) {
            if (e.type === 'ready') startPlugin();
        });
    }
})();
