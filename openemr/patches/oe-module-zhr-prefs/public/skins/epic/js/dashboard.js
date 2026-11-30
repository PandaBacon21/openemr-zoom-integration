/*
 * Epic-style patient dashboard layout.
 *
 * Restructures OpenEMR's own Medical Record Dashboard rather than rendering
 * replacement content: the section nav (Dashboard, History, Assessments,
 * Report, Documents…) moves from a horizontal bar into a left column, and
 * the existing cards flow beside it.
 *
 * An earlier version rendered its own summary cards from the snapshot
 * endpoint. That was wrong on two counts — it duplicated data the page
 * already shows, and it disagreed with it (ListService returns different
 * rows than the dashboard's own Medical Problems card). Everything here now
 * comes from the same places OpenEMR already uses; only the arrangement
 * changes.
 *
 * Elements are MOVED, never recreated, so every link, dropdown and edit
 * action keeps its handlers.
 */
(function () {
    /* The chart nav's own link to this page, used both to identify the nav and
     * to hang the section list off the Dashboard entry. */
    var DASHBOARD_LINK = 'a[href*="summary/demographics.php"]';

    function el(tag, className) {
        var node = document.createElement(tag);
        if (className) {
            node.className = className;
        }
        return node;
    }

    /*
     * Every page that includes dashboard_header.php carries this nav —
     * Dashboard, History, Assessments, Report, Documents, Transactions,
     * Issues, Ledger and External Data — so all of them get the same layout
     * rather than only the dashboard.
     *
     * Detected by the nav's own link to the patient dashboard, not by
     * pathname and not by #myNavbar alone: four billing pages reuse that id
     * for an unrelated navbar, and keying on it would restructure those too.
     */
    function chartNav() {
        var collapse = document.getElementById('myNavbar');
        if (!collapse || !collapse.querySelector(DASHBOARD_LINK)) {
            return null;
        }

        var nav = collapse.closest('nav');
        return nav && nav.querySelector('.navbar-nav') ? nav : null;
    }

    /* ── Dashboard section list ───────────────────────────────────────── */

    /*
     * The section list only makes sense on the dashboard itself — its entries
     * scroll to cards that exist on no other chart page. On History, Report
     * and the rest, Dashboard stays a plain link.
     */
    function onDashboard() {
        return window.location.pathname.indexOf('summary/demographics.php') !== -1;
    }

    /*
     * The dashboard's cards, paired with their headings, in document order.
     *
     * Every card on the page is a <section class="card"> whose heading is the
     * first direct anchor inside h6.card-title (templates/patient/card/
     * card_base.html.twig). Reading the titles off the rendered page rather
     * than hardcoding a list means the nav automatically reflects whatever
     * this user is actually shown — the cards are ACL-gated and several can
     * be hidden per-user, so a fixed list would advertise sections that are
     * not there.
     */
    function dashboardSections(main) {
        var sections = [];

        main.querySelectorAll('section.card').forEach(function (card) {
            /*
             * Only outermost cards are navigation targets. A card nested in
             * another card's body would otherwise appear as a sibling entry
             * pointing into the middle of its parent.
             */
            if (card.parentElement && card.parentElement.closest('section.card')) {
                return;
            }

            /*
             * "> a" matters: the Add and Edit buttons are also anchors under
             * h6.card-title, wrapped in a <span>. A descendant selector would
             * pick whichever came first and label the entry with an icon.
             */
            var heading = card.querySelector('.card-title > a');
            var title = heading ? heading.textContent.trim() : '';
            if (title) {
                sections.push({ title: title, card: card });
            }
        });

        return sections;
    }

    /*
     * Builds (or refreshes) the section list under the Dashboard nav entry.
     *
     * Cards load their bodies asynchronously, so the MutationObserver fires
     * many times after first paint. The title signature lets repeat calls
     * exit without rebuilding — rebuilding every time would discard the list
     * and its click handlers several times a second while the page settles.
     */
    function renderSectionNav(nav, main) {
        if (!onDashboard()) {
            return;
        }

        var link = nav.querySelector(DASHBOARD_LINK);
        var item = link && link.closest('li');
        if (!item) {
            return;
        }

        var sections = dashboardSections(main);
        if (!sections.length) {
            return;
        }

        var signature = sections.map(function (section) {
            return section.title;
        }).join('|');

        var list = item.querySelector('.zhr-section-nav');
        if (list && list.getAttribute('data-zhr-sections') === signature) {
            return;
        }

        if (!list) {
            list = el('ul', 'zhr-section-nav');
            item.appendChild(list);
        }
        list.textContent = '';
        list.setAttribute('data-zhr-sections', signature);

        sections.forEach(function (section) {
            var entry = el('li');
            var anchor = el('a', 'zhr-section-link');
            anchor.href = '#';
            anchor.textContent = section.title;

            /*
             * The card element is held in the closure rather than linked by
             * id: several cards share their id with the collapse target their
             * heading toggles, and an href="#id" would fight that behaviour.
             */
            anchor.addEventListener('click', function (event) {
                event.preventDefault();
                section.card.scrollIntoView({ behavior: 'smooth', block: 'start' });
            });

            entry.appendChild(anchor);
            list.appendChild(entry);
        });
    }

    function restructure() {
        if (document.querySelector('.zhr-chart-layout')) {
            return;
        }

        /*
         * These pages carry THREE nav elements: a title/action bar, this
         * section nav, and an insurance list nav. Selecting on 'nav.navbar'
         * matched the title bar first and moved that into the left column
         * instead — the section nav stayed put and the expand/help icons
         * ended up in the sidebar.
         */
        var nav = chartNav();
        if (!nav) {
            return;
        }

        /*
         * The layout is anchored at BODY level, not at the nav's parent.
         *
         * Each chart page nests its nav differently — History wraps it in
         * the page's own card, the dashboard does not — so restructuring in
         * place produced a different result on every page. Hoisting to body
         * gives all ten pages the same two-column shape regardless of how
         * their markup is arranged.
         */
        var body = document.body;
        var layout = el('div', 'zhr-chart-layout');
        var navColumn = el('div', 'zhr-chart-nav');
        var main = el('div', 'zhr-chart-main');
        layout.appendChild(navColumn);
        layout.appendChild(main);

        // Collect the existing body children first: appending to `main`
        // while iterating a live childNodes list would skip half of them.
        var existing = Array.prototype.slice.call(body.childNodes);

        body.appendChild(layout);
        existing.forEach(function (node) {
            // Scripts and modals move with everything else; they stay in the
            // document, only their nesting changes.
            main.appendChild(node);
        });

        navColumn.appendChild(nav);
    }

    /*
     * One full pass. Safe to repeat: restructure() exits once the layout
     * exists and renderSectionNav() exits once the card titles stop changing.
     */
    function apply() {
        restructure();

        var nav = chartNav();
        var main = document.querySelector('.zhr-chart-main');
        if (nav && main) {
            renderSectionNav(nav, main);
        }
    }

    function start() {
        if (!chartNav()) {
            return;
        }

        apply();

        /*
         * The dashboard loads several cards asynchronously, which can move
         * content around after first paint, so re-check rather than assume a
         * single pass is enough. Both steps of apply() are guarded, so
         * repeats are cheap no-ops.
         */
        if (window.MutationObserver && document.body) {
            var pending = null;
            new MutationObserver(function () {
                window.clearTimeout(pending);
                pending = window.setTimeout(apply, 50);
            }).observe(document.body, { childList: true, subtree: true });
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', start);
    } else {
        start();
    }
})();
