/*
 * Adds "Demo Preferences" to the shell's user menu, beside Settings.
 *
 * Not a skin asset: where the module's own page is reached from is a module
 * decision, so this ships for every skin — the same as the Admin menu entry.
 * src/UserMenuListener.php emits the <script> tag and passes the URL and
 * label on it as data attributes.
 *
 * Why client-side at all: the user menu is NOT built from the menu tree that
 * MenuEvent exposes. It is a fixed Knockout template
 * (templates/interface/main/tabs/user_data_template.html.twig) with no
 * extension point inside it, so there is nothing for a PHP listener to add to.
 */
(function () {
    var script = document.currentScript;
    if (!script) {
        return;
    }

    var url = script.getAttribute('data-zhr-settings-url') || '';
    var label = script.getAttribute('data-zhr-label') || 'Demo Preferences';
    if (!url) {
        return;
    }

    /*
     * Opens the page the way every other entry in this menu does — reusing
     * the 'msc' tab rather than adding one, and restoring the session first
     * (see editSettings / changePassword in user_data_view_model.js). Calling
     * the shell's own helpers keeps this consistent with the rest of the menu
     * instead of reimplementing tab handling.
     */
    function open(event) {
        event.preventDefault();

        if (typeof window.navigateTab !== 'function') {
            return;
        }

        window.navigateTab(window.webroot_url + url, 'msc', function () {
            if (typeof window.activateTabByName === 'function') {
                window.activateTabByName('msc', true);
            }
        });
    }

    function entry() {
        var item = document.createElement('li');
        item.className = 'zhr-prefs-menu-item';

        var anchor = document.createElement('a');
        anchor.className = 'dropdown-item';
        anchor.href = '#';

        var icon = document.createElement('i');
        icon.className = 'fa fa-fw pr-2 text-muted fa-sliders-h';
        icon.setAttribute('aria-hidden', 'true');

        anchor.appendChild(icon);
        // Matches the &nbsp; the sibling entries use between icon and text.
        anchor.appendChild(document.createTextNode(' ' + label));
        anchor.addEventListener('click', open);

        item.appendChild(anchor);
        return item;
    }

    /** @return {boolean} true once the menu exists, so polling can stop. */
    function inject() {
        var menu = document.getElementById('userdropdown');
        if (!menu) {
            return false;
        }
        if (menu.querySelector('.zhr-prefs-menu-item')) {
            return true;
        }

        /*
         * Placed directly after Settings, which is what it belongs with.
         * Located by its binding rather than its text so translated installs
         * still match. If Settings is ever removed the entry still lands in
         * the menu, just at the end.
         */
        var settings = menu.querySelector('[data-bind*="editSettings"]');
        var after = settings ? settings.closest('li') : null;

        if (after && after.parentNode === menu) {
            menu.insertBefore(entry(), after.nextSibling);
        } else {
            menu.appendChild(entry());
        }

        return true;
    }

    /*
     * This script runs at the foot of main.php, before Knockout has applied
     * its bindings, so #userdropdown does not exist yet. The observer catches
     * it the moment the user-data template renders.
     */
    function start() {
        if (inject() || !window.MutationObserver) {
            return;
        }

        var observer = new MutationObserver(function () {
            if (inject()) {
                observer.disconnect();
            }
        });
        observer.observe(document.body, { childList: true, subtree: true });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', start);
    } else {
        start();
    }
})();
