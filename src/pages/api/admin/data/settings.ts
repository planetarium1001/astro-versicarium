import type { APIRoute } from 'astro';
import { createAdminJsonResponse } from '../../../../lib/admin-console/admin-api';
import { requireDevOnly } from '../../../../lib/admin-console/security/dev-only';
import { createAdminSettingsExportBundle, getAdminSettingsExportFileName } from '../../../../lib/admin-console/settings-data';
import { getEditableThemeSettingsState } from '../../../../lib/theme-settings';

const handleGet: APIRoute = async () => {
  const editableState = getEditableThemeSettingsState();
  if (!editableState.ok) {
    return createAdminJsonResponse(editableState, { status: 409 });
  }

  const bundle = createAdminSettingsExportBundle(editableState.payload);
  return createAdminJsonResponse(bundle, {
    headers: {
      'content-disposition': `attachment; filename="${getAdminSettingsExportFileName(bundle.manifest.createdAt)}"`
    }
  });
};

export const GET: APIRoute = requireDevOnly(handleGet);
