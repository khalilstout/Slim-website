<?php
/**
 * 0.2.0 : la page d'erreur 404 affiche la chambre (hook actionOutputHTMLBefore).
 * Exécuté par PrestaShop sur une boutique où le module était déjà installé en 0.1.0.
 */
if (!defined('_PS_VERSION_')) {
    exit;
}

function upgrade_module_0_2_0($module)
{
    return $module->registerHook('actionOutputHTMLBefore');
}
