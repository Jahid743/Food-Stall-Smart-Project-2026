from dataclasses import dataclass


@dataclass(frozen=True)
class Bill:
    subtotal: float
    discount: float
    total: float
    coupon_code: str | None


class DataController:
    def __init__(self) -> None:
        self._menu: dict[str, float] = {}
        self._stock: dict[str, int] = {}

    def add_item(self, name: str, price: float, quantity: int) -> None:
        if price < 0:
            raise ValueError("Price cannot be negative.")
        if quantity < 0:
            raise ValueError("Quantity cannot be negative.")
        self._menu[name] = float(price)
        self._stock[name] = int(quantity)

    def update_stock(self, name: str, quantity: int) -> None:
        if name not in self._stock:
            raise KeyError(f"Item not found: {name}")
        if quantity < 0:
            raise ValueError("Quantity cannot be negative.")
        self._stock[name] = int(quantity)

    def item_price(self, name: str) -> float:
        if name not in self._menu:
            raise KeyError(f"Item not found: {name}")
        return self._menu[name]

    def available_stock(self, name: str) -> int:
        if name not in self._stock:
            raise KeyError(f"Item not found: {name}")
        return self._stock[name]

    def consume_stock(self, name: str, quantity: int) -> None:
        if quantity <= 0:
            raise ValueError("Quantity must be greater than zero.")
        current = self.available_stock(name)
        if quantity > current:
            raise ValueError("Insufficient stock.")
        self._stock[name] = current - quantity


class CouponController:
    def __init__(self) -> None:
        self._coupons: dict[str, dict[str, float | bool | None]] = {}

    def add_coupon(
        self,
        code: str,
        discount_percent: float,
        min_bill: float = 0.0,
        max_discount: float | None = None,
        active: bool = True,
    ) -> None:
        if not (0 <= discount_percent <= 100):
            raise ValueError("Discount percent must be between 0 and 100.")
        if min_bill < 0:
            raise ValueError("Minimum bill cannot be negative.")
        if max_discount is not None and max_discount < 0:
            raise ValueError("Maximum discount cannot be negative.")
        self._coupons[code.upper()] = {
            "discount_percent": float(discount_percent),
            "min_bill": float(min_bill),
            "max_discount": max_discount if max_discount is None else float(max_discount),
            "active": bool(active),
        }

    def calculate_discount(self, code: str | None, subtotal: float) -> float:
        if not code:
            return 0.0
        coupon = self._coupons.get(code.upper())
        if not coupon or not coupon["active"]:
            return 0.0
        if subtotal < float(coupon["min_bill"]):
            return 0.0
        raw_discount = subtotal * (float(coupon["discount_percent"]) / 100.0)
        max_discount = coupon["max_discount"]
        if max_discount is not None:
            return min(raw_discount, float(max_discount))
        return raw_discount


class BillingSystem:
    def __init__(self, data_controller: DataController, coupon_controller: CouponController) -> None:
        self.data_controller = data_controller
        self.coupon_controller = coupon_controller

    def create_bill(self, order_items: dict[str, int], coupon_code: str | None = None) -> Bill:
        if not order_items:
            raise ValueError("Order cannot be empty.")

        subtotal = 0.0
        for item, quantity in order_items.items():
            if quantity <= 0:
                raise ValueError("Quantity must be greater than zero.")
            price = self.data_controller.item_price(item)
            if quantity > self.data_controller.available_stock(item):
                raise ValueError("Insufficient stock.")
            subtotal += price * quantity

        for item, quantity in order_items.items():
            self.data_controller.consume_stock(item, quantity)

        discount = self.coupon_controller.calculate_discount(coupon_code, subtotal)
        total = subtotal - discount
        return Bill(
            subtotal=round(subtotal, 2),
            discount=round(discount, 2),
            total=round(total, 2),
            coupon_code=coupon_code.upper() if coupon_code else None,
        )
