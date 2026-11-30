/*
 * Epic-style patient storyboard rail.
 *
 * A persistent left rail showing the active patient, visible across every
 * workspace tab — the Epic model, per the handoff spec.
 *
 * Runs ONLY in the top-level shell (interface/main/tabs/main.php). The skin's
 * assets are injected into every document including tab iframes, so the guard
 * on #mainFrames_div and left_nav is what keeps this out of the iframes,
 * where it would render a second rail inside each tab.
 *
 * No template change is needed: #mainFrames_div is already d-flex flex-row
 * with #framesDisplay inside it, so prepending an <aside> puts the rail to
 * the left of the tab content.
 *
 * Data comes from the same public/snapshot.php endpoint as the Schedule
 * panel, so the ACL rules are identical and enforced server-side.
 */
(function () {
    var ENDPOINT = '/interface/modules/custom_modules/oe-module-zhr-prefs/public/snapshot.php';

    var rail = null;
    var inFlight = null;

    /*
     * Remembered so the label can be re-applied when the tab list changes.
     * Selecting a patient renders the rail before the chart tab necessarily
     * exists — it only opens when the chart is actually entered — so a single
     * rename at render time matched nothing.
     */
    var chartTabLabel = null;

    /*
     * Pages that own a patient panel of their own. The Schedule renders the
     * snapshot panel beside its table, so showing the shell rail as well left
     * two panels on screen — and because the rail follows the chart while the
     * panel follows the selected row, they could show DIFFERENT patients.
     */
    var SUPPRESS_ON = [/patient_tracker\.php/];

    /*
     * The card's encounter actions ship as bare icons with only a title
     * attribute, which reads as nothing in a demo. Keyed on the Knockout
     * binding rather than the icon class: the binding is the element's actual
     * purpose, whereas fa-history/fa-plus are reused elsewhere in the card.
     */
    var CARD_ACTION_LABELS = [
        { binding: 'clickEncounterList', label: 'Visit History' },
        { binding: 'clickNewEncounter', label: 'New Encounter' }
    ];

    /* src of whichever tab iframe is currently visible. */
    function activeFrameSrc() {
        var frames = document.querySelectorAll('#framesDisplay .frameDisplay');
        for (var i = 0; i < frames.length; i++) {
            if (window.getComputedStyle(frames[i]).display !== 'none') {
                var frame = frames[i].querySelector('iframe');
                return frame ? (frame.getAttribute('src') || '') : '';
            }
        }
        return '';
    }

    /*
     * Hides the rail without clearing it — the adopted patient card and its
     * live Knockout bindings must survive, so this toggles visibility only.
     */
    function syncVisibility() {
        if (!rail) {
            return;
        }

        var src = activeFrameSrc();
        var suppressed = SUPPRESS_ON.some(function (pattern) {
            return pattern.test(src);
        });

        rail.classList.toggle('zhr-storyboard--suppressed', suppressed);

        // The chart tab may have opened since the snapshot loaded.
        if (chartTabLabel) {
            renameChartTab(chartTabLabel);
        }
    }

    function watchActiveTab() {
        var frames = document.getElementById('framesDisplay');
        if (!frames || !window.MutationObserver || frames.zhrWatched) {
            return;
        }
        frames.zhrWatched = true;

        var pending = null;
        new MutationObserver(function () {
            window.clearTimeout(pending);
            pending = window.setTimeout(syncVisibility, 50);
        }).observe(frames, { attributes: true, childList: true, subtree: true });

        syncVisibility();
    }

    function isShell() {
        return !!document.getElementById('mainFrames_div');
    }

    function el(tag, className, text) {
        var node = document.createElement(tag);
        if (className) {
            node.className = className;
        }
        if (text !== undefined && text !== null && text !== '') {
            node.textContent = text;
        }
        return node;
    }

    function ensureRail() {
        if (rail && document.body.contains(rail)) {
            return rail;
        }

        var frames = document.getElementById('mainFrames_div');
        if (!frames) {
            return null;
        }

        rail = el('aside', 'zhr-storyboard');
        rail.setAttribute('aria-label', 'Patient storyboard');

        /*
         * Three regions. The bar carries the close action and is built once.
         * The card region holds OpenEMR's own patient card, moved here from
         * the top of the shell, and is NEVER cleared — emptying it would tear
         * out live Knockout bindings and the encounter controls would stop
         * working. The body region is ours to re-render freely.
         */
        rail.appendChild(closeBar());
        rail.appendChild(el('div', 'zhr-storyboard-card'));
        rail.appendChild(el('div', 'zhr-storyboard-body'));

        frames.insertBefore(rail, frames.firstChild);
        return rail;
    }

    /*
     * Moves the shell's patient card into the rail rather than hiding it and
     * rebuilding its contents. The card carries the patient picture and the
     * encounter selector / new-encounter actions, all Knockout-bound — moving
     * the element preserves those bindings and handlers; recreating them
     * would not.
     */
    function adoptPatientCard(target) {
        var card = document.getElementById('attendantData');
        var slot = target.querySelector('.zhr-storyboard-card');
        if (card && slot && card.parentNode !== slot) {
            slot.appendChild(card);
        }
        return !!card;
    }

    /*
     * Labels are APPENDED to the existing buttons rather than the markup
     * rebuilt, so the Knockout click bindings survive.
     *
     * Re-applied on every show(): the card's contents sit inside a
     * "ko if: patient" block, so Knockout recreates these buttons — and drops
     * our labels with them — each time the active patient changes.
     */
    function labelCardActions(target) {
        var card = target.querySelector('.zhr-storyboard-card');
        if (!card) {
            return;
        }

        CARD_ACTION_LABELS.forEach(function (action) {
            var button = card.querySelector('[data-bind*="' + action.binding + '"]');
            if (!button || button.querySelector('.zhr-btn-label')) {
                return;
            }
            button.appendChild(el('span', 'zhr-btn-label', action.label));
        });
    }

    /*
     * Closes the chart, as the card's own "×" does.
     *
     * Delegates to that anchor instead of reimplementing the teardown so the
     * two stay in step — the binding there drives tab closing, the session
     * unset and the Patient Finder hand-off, and duplicating any of it would
     * rot. The global is only a fallback for the card being absent; it is the
     * same function the binding resolves to (clearPatient in
     * tabs_view_model.js), and wrap() has already intercepted it, so either
     * path also closes this rail.
     */
    function closeRecord() {
        var action = rail && rail.querySelector('[data-bind*="clearPatient"]');
        if (action) {
            action.click();
        } else if (typeof window.clearPatient === 'function') {
            window.clearPatient();
        }
    }

    /*
     * The close control, pulled out of the card and given a label.
     *
     * It lives in the rail itself rather than being moved out of the card,
     * because Knockout rebuilds the card's contents on every patient change —
     * a relocated anchor would be orphaned from its binding context and a
     * fresh "×" would reappear in the name line anyway. css hides that
     * original; this button drives it.
     */
    function closeBar() {
        var bar = el('div', 'zhr-storyboard-bar');

        var button = el('button', 'zhr-close-record');
        button.type = 'button';
        button.title = 'Close Patient Chart';

        var icon = el('i', 'fa fa-times');
        icon.setAttribute('aria-hidden', 'true');
        button.appendChild(icon);
        button.appendChild(el('span', null, 'Close Record'));
        button.addEventListener('click', closeRecord);

        bar.appendChild(button);
        return bar;
    }

    /*
     * Keeps the chart tab's title pinned to `label`.
     *
     * The subscription lives in its own function on purpose. Written inline
     * in the loop with `var tab = tabs[i]`, the closure captured the loop
     * VARIABLE rather than its value, so when the subscriber later fired it
     * re-titled whichever tab the loop happened to end on — not the chart
     * tab.
     */
    function pinTabTitle(tab, label) {
        if (tab.title() !== label) {
            tab.title(label);
        }

        /*
         * Every chart page loads into this same tab, and the `location`
         * binding in custom_bindings.js sets the tab title from each page as
         * it loads — so navigating to History and back overwrote the label
         * after we applied it. Subscribing re-asserts it.
         *
         * The equality check above stops recursion: re-setting the title
         * fires the subscriber again, but the second pass finds the value
         * already correct and does nothing.
         */
        if (tab.zhrTitleWatched) {
            return;
        }
        tab.zhrTitleWatched = true;

        tab.title.subscribe(function (value) {
            if (chartTabLabel && value !== chartTabLabel) {
                tab.title(chartTabLabel);
            }
        });
    }

    /*
     * Renames the chart tab to "Chart: Lastname, F".
     *
     * Tab titles are Knockout observables, so this sets the model rather than
     * touching the DOM — the binding then re-renders the tab itself.
     *
     * The tab is matched on its name and URL, not its current title: once
     * renamed the title no longer reads "Dashboard", so matching on text
     * would only work the first time.
     */
    function renameChartTab(label) {
        var vm = window.app_view_model;
        if (!vm || !vm.application_data || !vm.application_data.tabs) {
            return;
        }

        var tabs = vm.application_data.tabs.tabsList();
        tabs.forEach(function (tab) {
            var name = typeof tab.name === 'function' ? (tab.name() || '') : '';
            var url = typeof tab.url === 'function' ? (tab.url() || '') : '';

            // "pat" is the chart tab's name (loadCurrentPatient in
            // tabs_view_model.js); the URL is the more explicit signal.
            if (name === 'pat' || /summary\/demographics\.php/.test(url)) {
                pinTabTitle(tab, label);
            }
        });
    }

    function chartLabel(patient) {
        if (!patient || !patient.lname) {
            return null;
        }
        var initial = patient.fname ? patient.fname.charAt(0).toUpperCase() + '' : '';
        return 'Chart: ' + patient.lname + (initial ? ', ' + initial : '');
    }

    function statusLabel(code) {
        var statuses = window.ZHR_STATUSES || {};
        return statuses[code] ? statuses[code].label : null;
    }

    function initials(name) {
        return (name || '')
            .split(/[\s,]+/)
            .filter(Boolean)
            .slice(0, 2)
            .map(function (part) { return part.charAt(0).toUpperCase(); })
            .join('');
    }

    function block(title) {
        var section = el('section', 'zhr-storyboard-block');
        section.appendChild(el('h3', 'zhr-storyboard-heading', title));
        return section;
    }

    function pairs(list) {
        var dl = el('dl', 'zhr-storyboard-dl');
        list.forEach(function (pair) {
            if (!pair[1]) {
                return;
            }
            dl.appendChild(el('dt', null, pair[0]));
            dl.appendChild(el('dd', null, pair[1]));
        });
        return dl;
    }

    function render(data, target) {
        var p = data.patient || {};

        // Remembered as well as applied: the chart tab may not exist yet.
        chartTabLabel = chartLabel(p);
        if (chartTabLabel) {
            renameChartTab(chartTabLabel);
        }

        /*
         * The adopted card already renders the patient name and picture, so
         * our own identity header is only used as a fallback when the card
         * is absent — showing both would print the name twice.
         */
        var hasCard = document.getElementById('attendantData');
        var header = hasCard ? null : el('div', 'zhr-storyboard-header');
        if (header) {
            header.appendChild(el('div', 'zhr-storyboard-avatar', initials(p.name)));

            var identity = el('div', 'zhr-storyboard-identity');
            identity.appendChild(el('div', 'zhr-storyboard-name', p.name || '—'));
            identity.appendChild(el('div', 'zhr-storyboard-meta',
                [p.sex, p.dob].filter(Boolean).join(' · ')));
            identity.appendChild(el('div', 'zhr-storyboard-meta',
                p.pid ? 'PID ' + p.pid : ''));
            header.appendChild(identity);
            target.appendChild(header);
        }
        // No separate meta line: the adopted card already shows name and DOB,
        // and PID and sex are in the Patient block below, so a third copy was
        // pure duplication.

        /*
         * Allergies lead, as in the spec — it is the one block a clinician
         * must not miss. An undefined value means the viewer lacks the
         * clinical ACL, which is different from having none on file, so the
         * box is omitted entirely rather than reading "No known allergies".
         */
        if (data.allergies) {
            var allergyBox = el('div', 'zhr-storyboard-allergies');
            allergyBox.appendChild(el('div', 'zhr-storyboard-heading', 'Allergies'));
            if (data.allergies.length) {
                var list = el('ul', 'zhr-storyboard-list');
                data.allergies.forEach(function (item) {
                    list.appendChild(el('li', null, item.title));
                });
                allergyBox.appendChild(list);
            } else {
                allergyBox.appendChild(el('div', 'zhr-storyboard-none', 'No known allergies'));
            }
            target.appendChild(allergyBox);
        }

        var team = data.careTeam || {};

        // PID / PCP / Facility / Coverage / Phone, as the mockup's rail shows.
        var facts = block('Patient');
        facts.appendChild(pairs([
            ['PID', p.pid],
            ['Sex', p.sex],
            ['PCP', team.pcp],
            ['Facility', team.facility],
            ['Coverage', data.insurance ? data.insurance.plan : null],
            ['Phone', p.phone]
        ]));
        target.appendChild(facts);

        if (data.todaysVisit) {
            var v = data.todaysVisit;
            var today = block('Today');
            today.appendChild(el('div', 'zhr-storyboard-today',
                [v.time, v.type].filter(Boolean).join(' · ')));
            today.appendChild(el('div', 'zhr-storyboard-meta', v.provider));

            var actions = el('div', 'zhr-storyboard-actions');

            var status = (window.ZHR_STATUSES || {})[v.status];
            if (status) {
                actions.appendChild(
                    el('span', 'zhr-status zhr-status--' + status.key, status.label)
                );
            }

            /*
             * Same behaviour as the Schedule: the camera greens once the
             * patient is in the Zoom waiting room. pc_website is the same
             * meeting URL the Schedule launches.
             */
            if (v.meetingUrl) {
                var launch = document.createElement('a');
                launch.className = 'zhr-storyboard-launch';
                launch.href = v.meetingUrl;
                launch.target = '_blank';
                launch.rel = 'noopener noreferrer';
                launch.title = 'Start Zoom Meeting';
                if (v.status === '@' || v.status === '~') {
                    launch.classList.add('zhr-storyboard-launch--waiting');
                }
                var cam = el('i', 'fa fa-video');
                cam.setAttribute('aria-hidden', 'true');
                launch.appendChild(cam);
                launch.appendChild(el('span', null, 'Join'));
                actions.appendChild(launch);
            }

            today.appendChild(actions);
            target.appendChild(today);
        } else {
            var noVisit = block('Today');
            noVisit.appendChild(el('div', 'zhr-storyboard-none', 'No visit today'));
            target.appendChild(noVisit);
        }

        if (team.members && team.members.length) {
            var careTeam = block('Care Team');
            var list = el('ul', 'zhr-storyboard-list');
            team.members.forEach(function (member) {
                list.appendChild(el('li', null, member.name + ' (' + member.role + ')'));
            });
            careTeam.appendChild(list);
            target.appendChild(careTeam);
        }

        if (p.address) {
            var contact = block('Contact');
            contact.appendChild(pairs([['Address', p.address]]));
            target.appendChild(contact);
        }

        if (data.visits && data.visits.length) {
            var visits = block('Recent Visits');
            var vlist = el('ul', 'zhr-storyboard-list');
            data.visits.slice(0, 3).forEach(function (visit) {
                var item = el('li');
                var text = [visit.date, visit.reason].filter(Boolean).join(' — ');

                /*
                 * goToEncounter is the shell's own navigation — it loads the
                 * encounter tab and activates it. The rail runs in the shell,
                 * so it is available here; using it rather than a hand-built
                 * URL keeps tab behaviour and session handling intact.
                 */
                if (visit.encounter && typeof window.goToEncounter === 'function') {
                    var link = document.createElement('a');
                    link.href = '#';
                    link.textContent = text;
                    link.title = 'Open encounter ' + visit.encounter;
                    link.addEventListener('click', function (event) {
                        event.preventDefault();
                        if (typeof window.top.restoreSession === 'function') {
                            window.top.restoreSession();
                        }
                        window.goToEncounter(visit.encounter);
                    });
                    item.appendChild(link);
                } else {
                    item.textContent = text;
                }

                vlist.appendChild(item);
            });
            visits.appendChild(vlist);
            target.appendChild(visits);
        }
    }

    function show(pid, name) {
        var target = ensureRail();
        if (!target) {
            return;
        }

        target.classList.add('zhr-storyboard--open');
        adoptPatientCard(target);
        labelCardActions(target);
        watchActiveTab();
        syncVisibility();

        var body = target.querySelector('.zhr-storyboard-body');
        body.textContent = '';
        body.appendChild(el('div', 'zhr-storyboard-loading', name || 'Loading…'));

        // Supersede any in-flight request so switching patients quickly
        // cannot render an earlier one over a later one.
        var token = {};
        inFlight = token;

        fetch(ENDPOINT + '?pid=' + encodeURIComponent(pid), { credentials: 'same-origin' })
            .then(function (response) {
                if (!response.ok) {
                    throw new Error(String(response.status));
                }
                return response.json();
            })
            .then(function (data) {
                if (inFlight !== token) {
                    return;
                }
                body.textContent = '';
                render(data, body);
            })
            .catch(function () {
                if (inFlight !== token) {
                    return;
                }
                body.textContent = '';
                body.appendChild(el('div', 'zhr-storyboard-none',
                    'Patient summary unavailable.'));
            });
    }

    function hide() {
        inFlight = null;
        chartTabLabel = null;
        renameChartTab('Dashboard');
        if (rail) {
            var body = rail.querySelector('.zhr-storyboard-body');
            if (body) {
                body.textContent = '';
            }
            rail.classList.remove('zhr-storyboard--open');
        }
    }

    /*
     * left_nav.setPatient is the shell's single entry point for "a patient
     * became active", and clearPatient closes the chart. Both are globals, so
     * they are wrapped rather than reimplemented — the original is always
     * called first and its return value preserved, so shell behaviour is
     * unchanged whether or not this rail is present.
     */
    function wrap() {
        if (!isShell()) {
            return;
        }

        if (window.left_nav && typeof window.left_nav.setPatient === 'function'
            && !window.left_nav.setPatient.zhrWrapped) {
            var originalSet = window.left_nav.setPatient;
            window.left_nav.setPatient = function (pname, pid) {
                var result = originalSet.apply(this, arguments);
                if (pid) {
                    show(pid, pname);
                }
                return result;
            };
            window.left_nav.setPatient.zhrWrapped = true;
        }

        if (typeof window.clearPatient === 'function' && !window.clearPatient.zhrWrapped) {
            var originalClear = window.clearPatient;
            window.clearPatient = function () {
                hide();
                return originalClear.apply(this, arguments);
            };
            window.clearPatient.zhrWrapped = true;
        }
    }

    function start() {
        if (!isShell()) {
            return;
        }

        wrap();

        /*
         * The shell's own scripts may not have defined these globals yet
         * depending on injection order, so retry briefly rather than assume.
         */
        var attempts = 0;
        var timer = window.setInterval(function () {
            wrap();
            attempts += 1;
            if (attempts > 20 || (window.left_nav && window.left_nav.setPatient
                && window.left_nav.setPatient.zhrWrapped)) {
                window.clearInterval(timer);
            }
        }, 250);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', start);
    } else {
        start();
    }
})();
