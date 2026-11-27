/**
 * Subagent settings page, node half. The empty apply exists so the plugin
 * appears in the host cordis.yml / Loader; the browser half owns the page
 * through exports["./client"], discovered from the package.json dsh.client
 * declaration. The `subagent`, `subagent-model-selection`, and
 * `subagent-delegation-ceiling-settings` namespaces the page edits are
 * registered by the delegation plugins, so this package registers no namespace
 * of its own.
 */

/** Host plugin body — no host-side behavior for this surface plugin. */
export function apply(): void {}
