// RehabRep screens use the ONE AthleteGuard login. This file keeps the names the screens import
// (getUser, saveLogin, updateUser, logout, homeFor) on top of ../profile.ts.
//   getUser()      the rehab profile of the signed-in login (GET /rehab/me), or null
//   saveLogin()    an invitation was accepted: start the AthleteGuard session from its login answer

import { clearRehabProfile, getRehabProfile, rehabHome, setRehabProfile, startSession } from "../profile";
import { tokenStore } from "../../api/client";

export function getToken() {
  return tokenStore.get();
}

export function getUser() {
  return getRehabProfile();
}

export function saveLogin(login, user) {
  if (login && login.access_token) startSession(login);
  if (user) setRehabProfile(user);
}

export function updateUser(user) {
  setRehabProfile(user);
}

export function logout() {
  clearRehabProfile();
}

export function homeFor(user) {
  return rehabHome(user || null);
}
