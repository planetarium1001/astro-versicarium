import type { SidebarNavId } from '@/lib/theme-settings';
import { ADMIN_SETTINGS_API_PATH } from '@/lib/admin-console/admin-api-paths';
import {
  ADMIN_NAV_IDS,
  getAdminFooterStartYearMax
} from '@/lib/admin-console/theme-shared';
import { createAdminImagePicker } from '../admin-shared/image-picker';
import {
  bindAdminThemeActionEvents,
  bindAdminThemeFieldEvents,
  bindAdminThemeNavigationGuard,
  bindAdminThemeSocialEvents
} from './bindings';
import {
  query,
  queryAdminThemeControls,
  queryAll
} from './controls';
import { createAdminThemeController } from './controller';
import { initDragSort } from './drag-sort';
import { createAdminFaviconUploads } from './favicon-uploads';
import { createFormCodec } from './form-codec';
import { createAdminThemeImageFields } from './image-fields';
import { createSocialLinks } from './social-links';
import { createAdminConsoleUiState } from './ui-state';
import { createValidation } from './validation';

const root = document.querySelector<HTMLElement>('[data-admin-root]');

if (!root) {
  // 当前页没有后台主题控制台。
} else {
  const controls = queryAdminThemeControls();

  if (!controls) {
    // 必需控件缺失，queryAdminThemeControls 已输出缺失项。
  } else {
    const endpoint = root.getAttribute('data-settings-endpoint') || ADMIN_SETTINGS_API_PATH;
    const footerStartYearMax = getAdminFooterStartYearMax();
    const getNavRows = (): HTMLElement[] => queryAll<HTMLElement>(root, '[data-nav-id]');

    const socialLinks = createSocialLinks({
      query,
      queryAll,
      socialCustomList: controls.socialCustomList,
      socialCustomHead: controls.socialCustomHead,
      socialCustomCountEl: controls.socialCustomCountEl,
      socialCustomAddBtn: controls.socialCustomAddBtn,
      socialCustomTemplate: controls.socialCustomTemplate,
      inputSiteSocialGithubOrder: controls.inputSiteSocialGithubOrder,
      inputSiteSocialXOrder: controls.inputSiteSocialXOrder,
      inputSiteSocialEmailOrder: controls.inputSiteSocialEmailOrder
    });

    const formCodec = createFormCodec({
      footerStartYearMax,
      query,
      getNavRows,
      controls,
      social: socialLinks
    });

    const getNavFieldTarget = (
      id: SidebarNavId,
      field: 'label' | 'ornament' | 'order' | 'visible'
    ): (() => HTMLElement | null) => () => {
      const row = query<HTMLElement>(root, `[data-nav-id="${id}"]`);
      return row ? query<HTMLElement>(row, `[data-nav-field="${field}"]`) : null;
    };

    const getFirstNavLabelTarget = (): HTMLElement | null => {
      const firstNavId = ADMIN_NAV_IDS[0];
      return firstNavId ? getNavFieldTarget(firstNavId, 'label')() : null;
    };

    const validation = createValidation({
      form: controls.form,
      queryAll,
      footerStartYearMax,
      socialCustomAddBtn: controls.socialCustomAddBtn,
      controls,
      social: {
        getPresetFieldTarget: socialLinks.getPresetFieldTarget,
        getCustomFieldTarget: socialLinks.getCustomFieldTarget,
        getCustomVisibilityTarget: socialLinks.getCustomVisibilityTarget
      },
      nav: {
        getNavFieldTarget,
        getFirstNavLabelTarget
      }
    });

    const statusTargets = [controls.statusEl, controls.statusInlineEl]
      .filter((target): target is HTMLElement => target !== null);
    const uiState = createAdminConsoleUiState({
      root,
      adminActions: controls.adminActions,
      dirtyBanner: controls.dirtyBanner,
      errorBanner: controls.errorBanner,
      errorTitleEl: controls.errorTitleEl,
      errorMessageEl: controls.errorMessageEl,
      errorListEl: controls.errorListEl,
      errorRetryBtn: controls.errorRetryBtn,
      validateBtn: controls.validateBtn,
      saveBtn: controls.saveBtn,
      statusTargets,
      statusLiveEl: controls.statusLiveEl,
      queryAll
    });

    const imagePicker = createAdminImagePicker();
    const faviconUploads = createAdminFaviconUploads({
      root,
      inputs: {
        png: controls.inputSiteFaviconPng,
        appleTouchIcon: controls.inputSiteFaviconAppleTouchIcon
      },
      setStatus: uiState.setStatus
    });
    const themeImageFields = createAdminThemeImageFields({
      root,
      picker: imagePicker,
      setStatus: uiState.setStatus,
      getFieldState: (field) => {
        if (field !== 'home.heroImageSrc') return { enabled: true };
        return {
          enabled: controls.inputHomeShowHero.checked,
          inactivePreviewText: '首页 Hero 图未启用'
        };
      }
    });

    const finalizeAppliedSettings = (): void => {
      socialLinks.getPresetRows().forEach((row) => {
        delete row.dataset.stashedHref;
        delete row.dataset.stashedOrder;
        socialLinks.syncPresetRow(row);
      });
      themeImageFields?.refreshAll();
      faviconUploads.refreshAll();
    };

    const syncEditableDerivedControls = (): void => {
      if (uiState.isConsoleLocked() || uiState.isSaving() || uiState.isValidating()) return;
      formCodec.syncAdminOverviewControls();
      formCodec.syncSidebarActionControls();
      formCodec.syncHomeIntroLinkControls();
      formCodec.syncHeroControls();
      formCodec.syncFooterYearControls();
      themeImageFields?.refresh('home.heroImageSrc');
    };

    const controller = createAdminThemeController({
      controls,
      endpoint,
      formCodec,
      uiState,
      validation,
      finalizeAppliedSettings,
      syncEditableDerivedControls
    });

    bindAdminThemeFieldEvents({
      controls,
      formCodec,
      themeImageFields,
      uiState,
      refreshDirty: controller.refreshDirty
    });
    bindAdminThemeSocialEvents({
      controls,
      query,
      socialLinks,
      uiState,
      refreshDirty: controller.refreshDirty
    });
    bindAdminThemeActionEvents({
      controls,
      controller,
      uiState
    });
    bindAdminThemeNavigationGuard({ uiState });

    const navGrid = query<HTMLElement>(root, '.admin-nav-grid');
    if (navGrid) {
      initDragSort({
        list: navGrid,
        rowSelector: '.admin-nav-row',
        handleSelector: '[data-drag-sort-handle]',
        orderInputSelector: '[data-nav-field="order"]',
        onReorder: controller.refreshDirty
      });
    }
    initDragSort({
      list: controls.socialCustomList,
      rowSelector: '[data-social-preset-row], [data-social-custom-row]',
      handleSelector: '[data-drag-sort-handle]',
      orderInputSelector: '[data-social-preset-field="order"], [data-social-custom-field="order"]',
      onReorder: controller.refreshDirty
    });

    controller.start();
  }
}
