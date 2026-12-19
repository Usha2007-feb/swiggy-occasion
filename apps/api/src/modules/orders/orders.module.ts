import { Module } from '@nestjs/common';
import { CheckoutService, SimulatedUpi } from './checkout.service';
import { FulfilmentService } from './fulfilment.service';
import { OrderEvents } from './order-events';
import { OrdersController } from './orders.controller';

@Module({
  controllers: [OrdersController],
  providers: [CheckoutService, SimulatedUpi, FulfilmentService, OrderEvents],
})
export class OrdersModule {}
