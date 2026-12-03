import { BrowserRouter, Routes, Route, useNavigate } from 'react-router-dom';
import { AuthProvider } from './contexts/AuthContext';
import { ThemeProvider } from './contexts/ThemeContext';
import RotaProtegida from './components/RotaProtegida';
import Layout from './components/layouts/Layout';
import { Toaster } from 'react-hot-toast';

import LandingPage from './pages/LandingPage';
import Login from './pages/Login';
import Cadastro from './pages/Cadastro';
import Dashboard from './pages/Dashboard';
import Contatos from './pages/Contatos';
import Negocios from './pages/Negocios';
import Configuracoes from './pages/Configuracoes';
import Relatorios from './pages/Relatorios';
import Tarefas from './pages/Tarefas';
import Equipe from './pages/Equipe';
import Produtos from './pages/Produtos';
import RotaAdmin from '@/components/RotaAdmin';
import CentralDeAjuda from '@/pages/CentralDeAjuda';
import ControleChamados from '@/pages/ControleChamados';
import ContaBloqueada from '@/pages/ContaBloqueada';
import Auditoria from '@/pages/Auditoria';

function CentralDeAjudaRota() {
  const navigate = useNavigate();
  return (
    <CentralDeAjuda
      onAbrirControleChamados={() => navigate('/app/chamados')}
    />
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <Toaster position="top-right" toastOptions={{ duration: 3000 }} />
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<LandingPage />} />
            <Route path="/login" element={<Login />} />
            <Route path="/cadastro" element={<Cadastro />} />
            <Route path="/conta-bloqueada" element={<ContaBloqueada />} />

            <Route
              path="/app"
              element={
                <RotaProtegida>
                  <Layout />
                </RotaProtegida>
              }
            >
              <Route index element={<Dashboard />} />
              <Route path="contatos" element={<Contatos />} />
              <Route path="negocios" element={<Negocios />} />
              <Route path="relatorios" element={<Relatorios />} />
              <Route path="tarefas" element={<Tarefas />} />
              <Route path="produtos" element={<Produtos />} />
              <Route path="equipe" element={<RotaAdmin><Equipe /></RotaAdmin>} />
              <Route path="configuracoes" element={<RotaAdmin><Configuracoes /></RotaAdmin>} />
              <Route path="central-de-ajuda" element={<CentralDeAjudaRota />} />
              <Route path="auditoria" element={<Auditoria />} />
              <Route path="chamados" element={<ControleChamados />} />
              
            </Route>
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </ThemeProvider>
  );
}