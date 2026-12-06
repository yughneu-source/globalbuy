import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './auth';
import { Layout } from './Layout';
import { Account } from './pages/Account';
import { Brands } from './pages/Brands';
import { Cart } from './pages/Cart';
import { Home } from './pages/Home';
import { Inquiry } from './pages/Inquiry';
import { Login } from './pages/Login';
import { OrderDetail, Orders } from './pages/Orders';
import { ProductDetail } from './pages/ProductDetail';
import { ProductList } from './pages/ProductList';
import { StatementDetail, Statements } from './pages/Statements';

export function App() {
  const { me, ready, can } = useAuth();
  if (!ready) return null;
  if (!me) return <Routes><Route path="*" element={<Login />} /></Routes>;
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Home />} />
        <Route path="products" element={<ProductList />} />
        <Route path="brands" element={<Brands />} />
        <Route path="p/:id" element={<ProductDetail />} />
        <Route path="cart" element={can('orderer') ? <Cart /> : <Navigate to="/" replace />} />
        <Route path="orders" element={<Orders />} />
        <Route path="orders/:id" element={<OrderDetail />} />
        <Route path="inquiry" element={can('orderer') ? <Inquiry /> : <Navigate to="/" replace />} />
        <Route path="statements" element={can('finance') ? <Statements /> : <Navigate to="/" replace />} />
        <Route path="statements/:id" element={can('finance') ? <StatementDetail /> : <Navigate to="/" replace />} />
        <Route path="account" element={<Account />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
