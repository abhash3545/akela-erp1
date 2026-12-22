import { ModulePage } from '@/components/ModulePage';
import { modules } from '@/lib/modules';

export const dynamicParams = false;
export const generateStaticParams = () => Object.keys(modules).map((module) => ({ module }));

export default async function Page({ params }: { params: Promise<{ module: string }> }) {
  const { module } = await params;
  return <ModulePage key={module} slug={module} />;
}
