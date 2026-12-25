export default function NotFound() {
  return (
    <div className="mx-auto flex w-full max-w-[430px] flex-1 items-center justify-center px-4 py-16">
      <div className="text-center">
        <p className="text-xs font-semibold tracking-[0.15em] text-[#F0C040] uppercase">404</p>
        <h1 className="mt-2 text-4xl font-black text-gold-gradient">Page not found</h1>
        <p className="mt-3 text-sm text-white/50">That page is not in PLU-Lumina.</p>
        <a href="/" className="mt-6 inline-flex min-h-11 items-center rounded-xl border border-[#F0C040]/30 px-5 text-xs font-bold tracking-widest text-[#F0C040] uppercase">
          Back home
        </a>
      </div>
    </div>
  );
}
