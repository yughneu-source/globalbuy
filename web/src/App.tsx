import { AfterSales } from './pages/AfterSales';
import { Reports } from './pages/Reports';
import { CreditRequests } from './pages/CreditRequests';
import { ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { Role, useAuth } from './auth';
import { Layout } from './Layout';
import { Account } from './pages/Account';
import { BrandDetail, Brands, ProductDetail } from './pages/Catalog';
import { Channels } from './pages/Channels';
import { CustomerDetail, Customers } from './pages/Customers';
import { Buyers } from './pages/Buyers';
import { Dashboard } from './pages/Dashboard';
import { DemandDetail, Demands } from './pages/Demands';
import { Dispatch } from './pages/Dispatch';
import { Login } from './pages/Login';
import { NewOrder } from './pages/NewOrder';
import { OrderDetail } from './pages/OrderDetail';
import { Orders } from './pages/Orders';
import { PriceRules } from './pages/PriceRules';
import { Categories, ProductImport, Products } from './pages/Products';
import { Receipts } from './pages/Receipts';
import { SettlementDetail, Settlements } from './pages/Settlements';
import { Tax } from './pages/Tax';
import { Users } from './pages/Users';
import { Settings } from './pages/Settings';
import { OrderImport } from './pages/OrderImport';
import { AuditLogs } from './pages/AuditLogs';
import { Warehouse } from './pages/Warehouse';

/** 没有权限的页面直接提示，而不是显示一堆接口报错 */
function Guard({ roles, children }: { roles: Role[]; children: ReactNode }) {
  const { can } = useAuth();
  return can(...roles) ? <>{children}</> : <div className="page"><div className="alert alert-warn">当前角色没有权限访问这个页面。</div></div>;
}

const ORDERS: Role[] = ['cs', 'wholesale_manager', 'finance', 'purchase_lead', 'warehouse'];
const DEMANDS: Role[] = ['cs', 'wholesale_manager', 'merchandiser'];
const CUSTOMERS: Role[] = ['cs', 'wholesale_manager', 'finance'];
const SETTLE: Role[] = ['finance', 'purchase_lead', 'wholesale_manager'];

export function App() {
  const { me, ready } = useAuth();
  if (!ready) return null;
  if (!me) return <Routes><Route path="*" element={<Login />} /></Routes>;
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Dashboard />} />
        <Route path="orders" element={<Guard roles={ORDERS}><Orders /></Guard>} />
        <Route path="orders/new" element={<Guard roles={['cs', 'wholesale_manager']}><NewOrder /></Guard>} />
        <Route path="orders/import" element={<Guard roles={['cs', 'wholesale_manager']}><OrderImport /></Guard>} />
        <Route path="orders/:id" element={<Guard roles={ORDERS}><OrderDetail /></Guard>} />
        <Route path="demands" element={<Guard roles={DEMANDS}><Demands /></Guard>} />
        <Route path="demands/:id" element={<Guard roles={DEMANDS}><DemandDetail /></Guard>} />
        <Route path="dispatch" element={<Guard roles={['purchase_lead']}><Dispatch /></Guard>} />
        <Route path="receipts" element={<Guard roles={['purchase_lead', 'finance']}><Receipts /></Guard>} />
        <Route path="warehouse" element={<Guard roles={['warehouse', 'finance']}><Warehouse /></Guard>} />
        <Route path="after-sales" element={<Guard roles={['cs', 'wholesale_manager', 'finance', 'warehouse', 'purchase_lead']}><AfterSales /></Guard>} />
        <Route path="tax" element={<Guard roles={['finance']}><Tax /></Guard>} />
        <Route path="reports" element={<Guard roles={['finance', 'wholesale_manager']}><Reports /></Guard>} />
        <Route path="settlements" element={<Guard roles={SETTLE}><Settlements /></Guard>} />
        <Route path="settlements/:id" element={<Guard roles={SETTLE}><SettlementDetail /></Guard>} />
        <Route path="brands" element={<Brands />} />
        <Route path="brands/:id" element={<BrandDetail />} />
        <Route path="products" element={<Products />} />
        <Route path="products/import" element={<Guard roles={['merchandiser']}><ProductImport /></Guard>} />
        <Route path="products/:id" element={<ProductDetail />} />
        <Route path="categories" element={<Categories />} />
        <Route path="price-rules" element={<PriceRules />} />
        <Route path="channels" element={<Channels />} />
        <Route path="customers" element={<Guard roles={CUSTOMERS}><Customers /></Guard>} />
        <Route path="customers/:id" element={<Guard roles={CUSTOMERS}><CustomerDetail /></Guard>} />
        <Route path="credit-requests" element={<Guard roles={['wholesale_manager', 'finance']}><CreditRequests /></Guard>} />
        <Route path="buyers" element={<Guard roles={['purchase_lead']}><Buyers /></Guard>} />
        <Route path="users" element={<Guard roles={['super_admin']}><Users /></Guard>} />
        <Route path="settings" element={<Guard roles={['finance']}><Settings /></Guard>} />
        <Route path="audit-logs" element={<Guard roles={['finance']}><AuditLogs /></Guard>} />
        <Route path="account" element={<Account />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
