import { Route, Routes } from 'react-router-dom'
import { MainShell } from './MainShell'
import { GlassSignInPage } from './pages/GlassSignInPage'
import { GlassSignUpPage } from './pages/GlassSignUpPage'
import { SignInRecoverPage } from './pages/SignInRecoverPage'

export default function App() {
  return (
    <Routes>
      <Route path="/sign-in/recover/*" element={<SignInRecoverPage />} />
      <Route path="/sign-in/*" element={<GlassSignInPage />} />
      <Route path="/sign-up/*" element={<GlassSignUpPage />} />
      <Route path="/*" element={<MainShell />} />
    </Routes>
  )
}
