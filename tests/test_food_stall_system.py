import unittest

from food_stall_system import BillingSystem, CouponController, DataController


class FoodStallSystemTests(unittest.TestCase):
    def setUp(self) -> None:
        self.data = DataController()
        self.data.add_item("Burger", 120.0, 20)
        self.data.add_item("Fries", 60.0, 15)
        self.coupons = CouponController()
        self.coupons.add_coupon("SAVE10", discount_percent=10, min_bill=100)
        self.coupons.add_coupon("CAP20", discount_percent=50, min_bill=0, max_discount=20)
        self.billing = BillingSystem(self.data, self.coupons)

    def test_data_control_updates_stock_after_bill(self) -> None:
        bill = self.billing.create_bill({"Burger": 2})
        self.assertEqual(240.0, bill.subtotal)
        self.assertEqual(18, self.data.available_stock("Burger"))

    def test_coupon_control_respects_minimum_bill(self) -> None:
        bill = self.billing.create_bill({"Fries": 1}, coupon_code="SAVE10")
        self.assertEqual(60.0, bill.subtotal)
        self.assertEqual(0.0, bill.discount)
        self.assertEqual(60.0, bill.total)

    def test_coupon_control_respects_discount_cap(self) -> None:
        bill = self.billing.create_bill({"Burger": 1}, coupon_code="CAP20")
        self.assertEqual(120.0, bill.subtotal)
        self.assertEqual(20.0, bill.discount)
        self.assertEqual(100.0, bill.total)

    def test_billing_system_raises_on_insufficient_stock(self) -> None:
        with self.assertRaises(ValueError):
            self.billing.create_bill({"Fries": 99}, coupon_code="SAVE10")


if __name__ == "__main__":
    unittest.main()
