import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const appRoot = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig(({ isSsrBuild }) => ({
  root: appRoot,
  appType: 'custom',
  plugins: [react()],
  resolve: {
    dedupe: ['react', 'react-dom']
  },
  ssr: {
    noExternal: ['@sadat-real-estate/contracts']
  },
  build: {
    outDir: path.resolve(appRoot, isSsrBuild ? 'dist/server' : 'dist/client'),
    emptyOutDir: true,
    manifest: !isSsrBuild,
    sourcemap: true,
    ...(isSsrBuild ? {} : {
      chunkSizeWarningLimit: 650,
      rollupOptions: {
        output: {
          onlyExplicitManualChunks: true,
          manualChunks(id: string) {
            const normalizedId = id.replaceAll('\\\\', '/');
            if (normalizedId.includes('/node_modules/react/') || normalizedId.includes('/node_modules/react-dom/')) return 'vendor-react';
            if (normalizedId.includes('/packages/contracts/')) return 'contracts';
            if (normalizedId.includes('/src/features/contracts/')) return 'api-client';
            if (normalizedId.includes('/node_modules/zod/')) return 'vendor-validation';
            if (normalizedId.includes('/src/features/localization/copy-catalog') || normalizedId.includes('/src/features/localization/messages/')) return 'locale-copy';
            if ([
              '/provider/image-fit-field.', '/provider/project-image.', '/provider_property/data.',
              '/admin_accounts/company-editor.', '/admin_ads/placement-guide.', '/admin_commissions/rent-field.'
            ].some(shared => normalizedId.includes(`/src/features${shared}`))) return 'feature-dashboard-shared';
            if (normalizedId.includes('/src/features/admin_home')) return 'feature-admin-home';
            if (normalizedId.includes('/src/features/admin_user_guide')) return 'feature-user-guide';
            if (normalizedId.includes('/src/features/admin_accounts/company-editor') || normalizedId.includes('/src/features/admin_properties/featured') || normalizedId.includes('/src/features/admin_rbac/delete-role') || normalizedId.includes('/src/features/admin_requests/staff-picker') || normalizedId.includes('/src/features/admin_ads/advertiser-link')) return 'feature-account-tools';
            if (normalizedId.includes('/src/features/admin/audit-presentation') || normalizedId.includes('/src/features/admin/notifications-audit-copy') || normalizedId.includes('/src/features/admin/audit-changes') || normalizedId.includes('/src/features/admin_rbac/permission-label')) return 'feature-admin-audit-copy';
            if (normalizedId.includes('/src/features/admin_settings/copy') || normalizedId.includes('/src/features/admin_settings/help')) return 'feature-admin-settings-copy';
            if (normalizedId.includes('/src/features/admin_properties/video') || normalizedId.includes('/src/features/admin_properties/photo') || normalizedId.includes('/src/features/admin_properties/payment-plans') || normalizedId.includes('/src/features/admin_properties/editor')) return 'feature-admin-property-media';
            if (normalizedId.includes('/src/features/admin_featured') || normalizedId.includes('/src/features/admin_accounts/identity-subscription')) return 'feature-featured-identity';
            if (normalizedId.includes('/src/features/admin_commissions')) return 'feature-admin-commissions';
            if (normalizedId.includes('/src/features/provider/advertising-copy') || normalizedId.includes('/src/features/provider/payment-accounts')) return 'feature-payment-copy';
            if (normalizedId.includes('/src/features/admin_content/city-statistics') || normalizedId.includes('/src/features/admin_content/population-form') || normalizedId.includes('/src/features/admin_ads/calendar') || normalizedId.includes('/src/features/admin_accounts/subscription-guide')) return 'feature-admin-content-tools';
            if (normalizedId.includes('/src/features/admin')) return 'feature-admin';
            if (normalizedId.includes('/src/features/admin_')) return 'feature-admin-operations';
            if (normalizedId.includes('/src/features/provider_property')) return 'feature-provider-property';
            if (normalizedId.includes('/src/features/provider/')) return 'feature-provider';
            if (normalizedId.includes('/src/features/seeker')) return 'feature-seeker';
            if (normalizedId.includes('/src/features/public') || normalizedId.includes('/src/features/content') || normalizedId.includes('/src/features/community')) return 'feature-public';
            return undefined;
          }
        }
      }
    })
  }
}));
