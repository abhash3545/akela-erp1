import './globals.css';
import { AuthProvider } from '@/components/AuthContext';
import { Shell } from '@/components/Shell';

export const metadata = { title: 'Akela Poultry ERP' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body><AuthProvider><Shell>{children}</Shell></AuthProvider></body>
    </html>
  );
}
