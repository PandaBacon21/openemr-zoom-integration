<?php

namespace Zoomly\ZhrPrefs;

use OpenEMR\Events\Main\Tabs\RenderEvent;

/**
 * Puts "Demo Preferences" in the shell's user menu, next to Settings.
 *
 * MenuEvent cannot reach that menu. It is not part of the menu tree at all —
 * it is a fixed Knockout template (templates/interface/main/tabs/
 * user_data_template.html.twig) listing Settings, Change Password, MFA, About
 * and Logout, with no extension point inside it. The only hook the shell
 * offers is RenderEvent::EVENT_BODY_RENDER_POST, dispatched at the foot of
 * interface/main/tabs/main.php, so the entry is inserted client-side once
 * Knockout has rendered the dropdown.
 *
 * Deliberately NOT a skin asset: which menu the module's own page hangs off is
 * a module decision, not a styling one, so this ships under every skin exactly
 * as the Admin menu entry does.
 */
class UserMenuListener
{
    private const SCRIPT = 'js/user_menu.js';

    private string $settingsUrl;
    private string $assetPath;
    private string $moduleRoot;

    public function __construct(string $settingsUrl, string $assetPath, string $moduleRoot)
    {
        $this->settingsUrl = $settingsUrl;
        $this->assetPath = $assetPath;
        $this->moduleRoot = rtrim($moduleRoot, DIRECTORY_SEPARATOR);
    }

    public function onRenderPost(RenderEvent $event): void
    {
        /*
         * The URL and label travel on the tag rather than being interpolated
         * into the script, so the file stays static, cacheable and free of
         * generated code. attr() is OpenEMR's own attribute escaper.
         */
        echo sprintf(
            '<script src="%s" data-zhr-settings-url="%s" data-zhr-label="%s"></script>' . "\n",
            attr($this->scriptUrl()),
            attr($this->settingsUrl),
            attr(xl('Demo Preferences'))
        );
    }

    /**
     * Stamped with the file's mtime for the same reason the skin assets are:
     * OpenEMR's own cache-buster is the version string, which only changes on
     * upgrade, so edits would otherwise be served from cache indefinitely.
     */
    private function scriptUrl(): string
    {
        $url = $this->assetPath . self::SCRIPT;

        $file = $this->moduleRoot . '/public/' . self::SCRIPT;
        $modified = is_file($file) ? filemtime($file) : false;

        return $modified !== false ? $url . '?m=' . $modified : $url;
    }
}
