import { expect, test } from '@playwright/test';
import { axe, login, panelAction } from '../helpers';

// src/extension-samples/InfoDialog.tsx: a fork's dialog action, registered with a static import (issue 18).

test('the sample Info action opens its dialog from More in the details panel, and Cancel closes it', async ({ page }) => {
  await login(page, undefined, '/browse/lib?sel=report');
  await panelAction(page, 'Info: report.pdf');
  const dialog = page.getByRole('dialog', { name: 'Info: report.pdf' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Version 1.2, last changed by Ann Author.');
  expect((await axe(page)).violations).toEqual([]);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
});
