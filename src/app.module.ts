import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuditController } from './audit/audit.controller';
import { AuthController } from './auth/auth.controller';
import { AuthGuard } from './auth/auth.guard';
import { AuthService } from './auth/auth.service';
import { LoginRateLimit } from './auth/rate-limit.guard';
import { CustomersController } from './customers/customers.controller';
import { LocationsController } from './locations/locations.controller';
import { PricingController } from './pricing/pricing.controller';
import { InventoryController } from './stock/inventory.controller';
import { StockService } from './stock/stock.service';
import { AccountingController } from './accounting/accounting.controller';
import { OrdersController } from './orders/orders.controller';
import { DispatchController } from './orders/dispatch.controller';
import { InvoicesController } from './invoices/invoices.controller';
import { TeamController } from './team/team.controller';
import { ReportsController } from './reports/reports.controller';
import { PaymentsController } from './accounting/payments.controller';
import { JournalService } from './accounting/journal.service';
import { TransfersController } from './stock/transfers.controller';
import { ProductsController } from './products/products.controller';
import { EmployeesController } from './employees/employees.controller';
import { HealthController } from './health/health.controller';
import { DashboardController } from './dashboard/dashboard.controller';
import { PrismaModule } from './prisma/prisma.module';
import { RolesController } from './roles/roles.controller';

@Module({
  imports: [PrismaModule],
  controllers: [HealthController, AuthController, EmployeesController, RolesController, AuditController, LocationsController, ProductsController, CustomersController, PricingController, InventoryController, TransfersController, AccountingController, OrdersController, DispatchController, InvoicesController, TeamController, ReportsController, PaymentsController, DashboardController],
  providers: [AuthService, StockService, JournalService, LoginRateLimit, { provide: APP_GUARD, useClass: AuthGuard }],
})
export class AppModule {}
