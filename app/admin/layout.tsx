import type { Metadata, Viewport } from "next";

// Lets the admin panel be added to a phone's home screen and open like an app (the public site is not affected).
// The home-screen icon is app/admin/apple-icon.png.
export const metadata: Metadata = {
  manifest: "/admin-app/manifest.webmanifest",
  appleWebApp: { capable: true, title: "Y ניהול", statusBarStyle: "default" },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { themeColor: "#3d4829" };

export default function AdminRootLayout({ children }: { children: React.ReactNode }) {
  return children;
}
