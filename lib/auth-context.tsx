"use client";

import type { User } from "@supabase/supabase-js";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { supabaseBrowser } from "./supabase/client";
import { createStore, type Store } from "./store";
import type { MarkingPattern, UserProfile } from "./types";

interface AuthContextValue {
  user: User | null;
  profile: UserProfile | null;
  loading: boolean;
  isAdmin: boolean;
  store: Store;
  refreshProfile: () => Promise<void>;
  updateProfile: (
    patch: Partial<Pick<UserProfile, "selected_chapters" | "marking_pattern" | "display_name">>,
  ) => Promise<void>;
  signOut: () => Promise<void>;
  claimAdmin: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function mapProfile(row: Record<string, unknown>): UserProfile {
  const selected = Array.isArray(row.selected_chapters) ? (row.selected_chapters as string[]) : [];
  const marking = row.marking_pattern === "pre_2025" ? "pre_2025" : "2025_2026";
  return {
    id: String(row.id),
    email: (row.email as string) ?? null,
    display_name: ((row.display_name as string | null) ?? null) || null,
    is_admin: Boolean(row.is_admin),
    selected_chapters: selected,
    marking_pattern: marking as MarkingPattern,
    updated_at: (row.updated_at as string) ?? null,
  };
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const mounted = useRef(true);

  const loadProfile = useCallback(async (u: User | null) => {
    if (!u) {
      setProfile(null);
      return;
    }
    const sb = supabaseBrowser();
    const { data, error } = await sb.from("user_profiles").select("*").eq("id", u.id).maybeSingle();
    if (error) {
      console.error("[auth] profile fetch failed", error.message);
      setProfile(null);
      return;
    }
    if (!data) {
      const { error: insertError } = await sb
        .from("user_profiles")
        .insert({ id: u.id, email: u.email ?? null })
        .select("*")
        .maybeSingle();
      if (insertError) {
        // The signup trigger may have created the row concurrently — re-read once.
        const { data: retry } = await sb.from("user_profiles").select("*").eq("id", u.id).maybeSingle();
        if (retry) setProfile(mapProfile(retry as Record<string, unknown>));
        else console.error("[auth] profile bootstrap failed", insertError.message);
        return;
      }
      const { data: created } = await sb.from("user_profiles").select("*").eq("id", u.id).maybeSingle();
      if (created) setProfile(mapProfile(created as Record<string, unknown>));
      return;
    }
    setProfile(mapProfile(data as Record<string, unknown>));
  }, []);

  useEffect(() => {
    mounted.current = true;
    const sb = supabaseBrowser();

    sb.auth
      .getUser()
      .then(async ({ data }) => {
        if (!mounted.current) return;
        setUser(data.user ?? null);
        await loadProfile(data.user ?? null);
        if (mounted.current) setLoading(false);
      })
      .catch(() => {
        if (mounted.current) setLoading(false);
      });

    const { data: sub } = sb.auth.onAuthStateChange((_event, session) => {
      const nextUser = session?.user ?? null;
      setUser(nextUser);
      void loadProfile(nextUser);
    });

    return () => {
      mounted.current = false;
      sub.subscription.unsubscribe();
    };
  }, [loadProfile]);

  const refreshProfile = useCallback(async () => {
    const sb = supabaseBrowser();
    const { data } = await sb.auth.getUser();
    await loadProfile(data.user ?? null);
  }, [loadProfile]);

  const updateProfile = useCallback(
    async (
      patch: Partial<Pick<UserProfile, "selected_chapters" | "marking_pattern" | "display_name">>,
    ) => {
      const sb = supabaseBrowser();
      const { data: auth } = await sb.auth.getUser();
      if (!auth.user) return;
      const { error } = await sb.from("user_profiles").update(patch).eq("id", auth.user.id);
      if (error) throw new Error(error.message);
      setProfile((prev) => (prev ? { ...prev, ...patch } : prev));
    },
    [],
  );

  const signOut = useCallback(async () => {
    await supabaseBrowser().auth.signOut();
    setUser(null);
    setProfile(null);
  }, []);

  const claimAdmin = useCallback(async () => {
    const { error } = await supabaseBrowser().rpc("claim_admin");
    if (error) throw new Error(error.message);
    await refreshProfile();
  }, [refreshProfile]);

  const store = useMemo(() => createStore(user?.id ?? null), [user?.id]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      profile,
      loading,
      isAdmin: Boolean(profile?.is_admin),
      store,
      refreshProfile,
      updateProfile,
      signOut,
      claimAdmin,
    }),
    [user, profile, loading, store, refreshProfile, updateProfile, signOut, claimAdmin],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}
