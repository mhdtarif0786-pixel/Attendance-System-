import { expect, test } from '@playwright/test';

test.describe('Smart Attendance 3-Portal E2E & Responsive UI', () => {
  test('Authentication Portal renders and supports Organization Owner Admin flow + User Portal isolation', async ({
    page,
  }) => {
    await page.goto('/auth/login');
    await expect(page.getByRole('heading', { name: /Sign in to your account/i })).toBeVisible();

    // Sign in as seeded Vertex Organization Owner
    await page.getByLabel(/Organization Workspace Slug/i).fill('vertex');
    await page.getByLabel(/Email Address/i).fill('owner@vertex.io');
    await page.getByLabel(/Password/i).fill('Password@123');
    await page.getByRole('button', { name: /Sign In/i }).click();

    // Admin Portal loads real DB dashboard KPIs
    await expect(page).toHaveURL(/\/admin\/dashboard/);
    await expect(page.getByRole('heading', { name: /Attendance Overview/i })).toBeVisible();
    await expect(page.getByText(/Total Registered Users/i)).toBeVisible();

    // Navigate to User Directory, Attendance & QR, Reports
    await page.getByRole('link', { name: /User Directory/i }).first().click();
    await expect(page).toHaveURL(/\/admin\/users/);
    await expect(page.getByText('Elena Vance')).toBeVisible();

    await page.getByRole('link', { name: /Reports & Exports/i }).first().click();
    await expect(page).toHaveURL(/\/admin\/reports/);
    await expect(page.getByRole('button', { name: /Export PDF/i })).toBeVisible();

    // Sign out
    await page.getByRole('button', { name: /Sign Out/i }).first().click();
    await expect(page).toHaveURL(/\/auth\/login/);

    // Sign in as Standard Employee -> lands in User Portal and cannot access Admin Portal
    await page.getByLabel(/Organization Workspace Slug/i).fill('vertex');
    await page.getByLabel(/Email Address/i).fill('employee@vertex.io');
    await page.getByLabel(/Password/i).fill('Password@123');
    await page.getByRole('button', { name: /Sign In/i }).click();

    await expect(page).toHaveURL(/\/portal\/dashboard/);
    await expect(page.getByText(/Welcome back, Daniel Brooks/i)).toBeVisible();

    // Attempt direct navigation to /admin/dashboard -> redirected back to /portal/dashboard
    await page.goto('/admin/dashboard');
    await expect(page).toHaveURL(/\/portal\/dashboard/);

    // Check-in and Check-out in User Portal
    const checkInBtn = page.getByRole('button', { name: /Check In Now/i });
    if (await checkInBtn.isVisible()) {
      await checkInBtn.click();
      await expect(page.getByText(/Checked in successfully/i)).toBeVisible();
    }
  });
});
