import { ALLERGENS } from "@twiggy/shared";
import { NavBar } from "@/components/layout/NavBar";
import { ProfileForm } from "@/components/profile/ProfileForm";
import { loadCities, loadProfile, requireSession } from "@/lib/dal";

export default async function ProfilePage({ searchParams }: { searchParams: Promise<{ welcome?: string }> }) {
  const session = await requireSession();
  const [profile, cities, { welcome }] = await Promise.all([loadProfile(session), loadCities(), searchParams]);

  return (
    <>
      <NavBar email={session.email} />
      <main className="mx-auto max-w-xl p-6">
        <h1 className="mb-1 text-xl font-semibold">Your food profile</h1>
        <p className="mb-6 text-sm text-neutral-600">
          {welcome
            ? "Welcome! Tell Genie what you eat. The server enforces this on every order, whatever the chat says."
            : "The server checks every cart and order against this profile."}
        </p>
        <ProfileForm profile={profile} cities={cities} allergens={[...ALLERGENS]} />
      </main>
    </>
  );
}
